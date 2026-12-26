"""Chiamata a Claude in streaming, con una scadenza complessiva."""
import json
import logging
import queue
import re
import threading
import time
import urllib.error
import urllib.request

import config

logger = logging.getLogger(__name__)
URL = "https://api.anthropic.com/v1/messages"


class ErroreClaude(Exception):
    def __init__(self, messaggio):
        super().__init__(messaggio)
        self.messaggio = messaggio


class Esito:
    def __init__(self, blocchi, completo):
        self.blocchi = blocchi
        self.completo = completo  # False = tempo scaduto o testo troncato

    def _dopo_ricerca(self):
        """Posizione del primo blocco successivo all'ultimo risultato di ricerca."""
        pos = [i for i, b in enumerate(self.blocchi) if b["type"] == "web_search_tool_result"]
        return pos[-1] + 1 if pos else 0

    @property
    def ha_risultati(self):
        return self._dopo_ricerca() > 0

    @property
    def testo(self):
        # Prima della ricerca c'e' solo l'annuncio "ora cerco": non va letto.
        if not self.ha_risultati and any(b["type"] == "server_tool_use" for b in self.blocchi):
            return ""
        t = "".join(b["text"] for b in self.blocchi[self._dopo_ricerca():] if b["type"] == "text")
        t = re.sub(r"\s+", " ", re.sub(r"[*_#`]+", "", t)).strip()
        if not self.completo:
            # Taglia all'ultima frase finita.
            fine = [m.end() for m in re.finditer(r"[.!?](?=\s|$)", t)]
            t = t[: fine[-1]] if fine else ""
        return t[:6000]

    def blocchi_ricerca(self):
        """Blocchi da rimandare a Claude per rispondere senza ripetere la ricerca."""
        return [
            b
            for b in self.blocchi[: self._dopo_ricerca()]
            if b["type"] in ("server_tool_use", "web_search_tool_result")
            or (b["type"] == "text" and b["text"].strip())
        ]


def _leggi(richiesta, coda, tempo):
    try:
        with urllib.request.urlopen(richiesta, timeout=tempo) as r:
            for riga in r:
                if riga.startswith(b"data:"):
                    coda.put(json.loads(riga[5:].decode("utf-8")))
        coda.put(None)
    except Exception as e:  # consegnato al thread principale
        coda.put(e)


def _errore(e):
    if isinstance(e, urllib.error.HTTPError):
        logger.error("Errore API %s: %s", e.code, e.read()[:500])
        if e.code == 401:
            return ErroreClaude("La chiave API non è valida.")
        if e.code == 429:
            return ErroreClaude("Hai raggiunto il limite di richieste. Riprova tra poco.")
        return ErroreClaude("Claude ha restituito un errore. Controlla credito e log.")
    logger.error("Errore di rete: %r", e)
    return ErroreClaude("Non riesco a collegarmi a Claude. Riprova.")


def chiedi(messaggi, scadenza, ricerca=False):
    """scadenza: istante time.monotonic() entro cui tornare comunque."""
    if not config.ANTHROPIC_API_KEY.startswith("sk-ant-"):
        raise ErroreClaude("Manca la chiave API nel file config.")
    corpo = {
        "model": config.MODEL,
        "max_tokens": config.MAX_TOKENS,
        "system": config.ISTRUZIONI + time.strftime(" Data di oggi: %Y-%m-%d.", time.gmtime()),
        "output_config": {"effort": config.IMPEGNO},
        "stream": True,
        "messages": messaggi,
    }
    if "haiku" in config.MODEL:
        # Sonnet e Opus 5.6 rifiutano questo parametro: ragionano sempre.
        corpo["thinking"] = {"type": "disabled"}
    if ricerca:
        luogo = {"type": "approximate", "country": "IT", "timezone": "Europe/Rome"}
        if config.CITTA:
            luogo["city"] = config.CITTA
        corpo["tools"] = [
            {
                "type": "web_search_20250305",
                "name": "web_search",
                "max_uses": 1,
                "user_location": luogo,
            }
        ]
    richiesta = urllib.request.Request(
        URL,
        data=json.dumps(corpo).encode("utf-8"),
        headers={
            "content-type": "application/json",
            "x-api-key": config.ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
        },
    )
    coda = queue.Queue()
    tempo = max(0.1, scadenza - time.monotonic())
    threading.Thread(target=_leggi, args=(richiesta, coda, tempo), daemon=True).start()

    finiti, aperti, motivo = [], {}, None
    while True:
        try:
            ev = coda.get(timeout=max(0.01, scadenza - time.monotonic()))
        except queue.Empty:
            break
        if isinstance(ev, Exception):
            if isinstance(ev, OSError) and time.monotonic() >= scadenza - 0.3:
                break  # e' solo la scadenza, non un guasto
            raise _errore(ev)
        if ev is None:
            break
        tipo = ev.get("type")
        if tipo == "content_block_start":
            aperti[ev["index"]] = [dict(ev["content_block"]), ""]
        elif tipo == "content_block_delta" and ev["index"] in aperti:
            voce, d = aperti[ev["index"]], ev["delta"]
            if d["type"] == "text_delta":
                voce[0]["text"] += d["text"]
            elif d["type"] == "input_json_delta":
                voce[1] += d["partial_json"]
        elif tipo == "content_block_stop" and ev["index"] in aperti:
            blocco, parziale = aperti.pop(ev["index"])
            if parziale:
                blocco["input"] = json.loads(parziale)
            blocco.pop("citations", None)
            finiti.append(blocco)
        elif tipo == "message_delta":
            motivo = ev["delta"].get("stop_reason") or motivo
        elif tipo == "message_stop":
            break
        elif tipo == "error":
            logger.error("Errore nello stream: %s", ev)
            raise ErroreClaude("Claude è sovraccarico. Riprova tra poco.")
    finiti += [aperti[i][0] for i in sorted(aperti)]
    return Esito(finiti, motivo not in (None, "max_tokens", "pause_turn"))

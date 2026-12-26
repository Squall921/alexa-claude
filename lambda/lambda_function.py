import json
import logging
import threading
import time
import urllib.request
from xml.sax.saxutils import escape

from ask_sdk_core.dispatch_components import (
    AbstractExceptionHandler,
    AbstractRequestHandler,
)
from ask_sdk_core.skill_builder import SkillBuilder
from ask_sdk_core.utils import is_intent_name, is_request_type
from ask_sdk_model import Intent, Slot
from ask_sdk_model.dialog import ElicitSlotDirective

import claude_client
import config
import memoria
from claude_client import ErroreClaude

logger = logging.getLogger()
logger.setLevel(logging.INFO)

# Alexa consegna solo il testo dopo la parola iniziale: qui la si ripristina.
PREFISSI = {
    "ChiediIntent": "",
    "CercaIntent": "cerca",
    "SeIntent": "se",
    "CosaIntent": "cosa",
    "ComeIntent": "come",
    "PercheIntent": "perché",
    "QuandoIntent": "quando",
    "DoveIntent": "dove",
    "ChiIntent": "chi",
    "QualeIntent": "quale",
    "QuantoIntent": "quanto",
}
CONTINUA = {"continua", "vai avanti", "prosegui", "sì continua"}
DIMENTICA = {"dimentica tutto", "cancella la memoria", "ricomincia da capo"}
STOP = {"stop", "basta", "esci", "fermati", "no grazie"}
SEGUITO = "Vuoi chiedermi altro?"


def rispondi(handler_input, testo, invito=SEGUITO):
    """Parla e resta in ascolto della prossima domanda."""
    return (
        handler_input.response_builder.speak(escape(testo))
        .ask(invito)
        .add_directive(
            ElicitSlotDirective(
                slot_to_elicit="query",
                updated_intent=Intent(
                    name="ChiediIntent", slots={"query": Slot(name="query")}
                ),
            )
        )
        .response
    )


def saluta(handler_input):
    return (
        handler_input.response_builder.speak("A presto.")
        .set_should_end_session(True)
        .response
    )


def annuncia(handler_input, testo):
    """Fa dire subito una frase ad Alexa mentre la ricerca e' in corso."""
    env = handler_input.request_envelope
    sistema = env.context.system
    richiesta = urllib.request.Request(
        sistema.api_endpoint + "/v1/directives",
        data=json.dumps(
            {
                "header": {"requestId": env.request.request_id},
                "directive": {"type": "VoicePlayer.Speak", "speech": testo},
            }
        ).encode("utf-8"),
        headers={
            "content-type": "application/json",
            "authorization": "Bearer {}".format(sistema.api_access_token),
        },
    )

    def invia():
        try:
            urllib.request.urlopen(richiesta, timeout=2).close()
        except Exception as e:  # facoltativo: la risposta arriva comunque
            logger.warning("Annuncio non riuscito: %r", e)

    threading.Thread(target=invia, daemon=True).start()


def elabora(handler_input, domanda):
    scadenza = time.monotonic() + config.TEMPO_MASSIMO
    utente = handler_input.request_envelope.context.system.user.user_id
    dati = memoria.leggi(utente)
    messaggi, sospeso = dati["messaggi"], dati.get("sospeso")

    if domanda.lower() in CONTINUA:
        if not sospeso and not messaggi:
            return rispondi(handler_input, "Non c'è niente da continuare. Dimmi pure.")
        if sospeso:
            domanda = sospeso["domanda"]
    else:
        sospeso = None

    ricerca = domanda.lower().startswith("cerca ")
    invio = messaggi + [{"role": "user", "content": domanda}]
    if sospeso and sospeso["blocchi"]:
        invio += [
            {"role": "assistant", "content": sospeso["blocchi"]},
            {"role": "user", "content": "Rispondi ora usando questi risultati, senza altre ricerche."},
        ]
    elif ricerca:
        annuncia(handler_input, "Cerco.")

    try:
        esito = claude_client.chiedi(invio, scadenza, ricerca)
    except ErroreClaude as e:
        return rispondi(handler_input, e.messaggio)

    testo = esito.testo
    if testo:
        nuovi = messaggi + [
            {"role": "user", "content": domanda},
            {"role": "assistant", "content": testo},
        ]
        memoria.scrivi(
            utente, {"messaggi": nuovi[-config.MAX_MESSAGGI:], "sospeso": None}
        )
        if esito.completo:
            return rispondi(handler_input, testo)
        return rispondi(handler_input, testo + " Se vuoi il resto, di' continua.")

    if esito.completo:
        return rispondi(handler_input, "Non ho ricevuto una risposta. Riprova.")

    # Tempo scaduto: si conservano i risultati gia' arrivati.
    blocchi = esito.blocchi_ricerca() or (sospeso["blocchi"] if sospeso else [])
    nuovo = {"domanda": domanda, "blocchi": blocchi}
    if not memoria.scrivi(utente, {"messaggi": messaggi, "sospeso": nuovo}):
        nuovo["blocchi"] = []
        memoria.scrivi(utente, {"messaggi": messaggi, "sospeso": nuovo})
    return rispondi(
        handler_input, "Ci sto ancora lavorando. Di' continua.", "Di' continua per la risposta."
    )


def dimentica(handler_input):
    utente = handler_input.request_envelope.context.system.user.user_id
    if memoria.scrivi(utente, {"messaggi": [], "sospeso": None}):
        return rispondi(handler_input, "Fatto, ho dimenticato tutto.")
    return rispondi(handler_input, "Non sono riuscito a cancellare la memoria. Riprova.")


class AvvioHandler(AbstractRequestHandler):
    def can_handle(self, handler_input):
        return is_request_type("LaunchRequest")(handler_input)

    def handle(self, handler_input):
        return rispondi(handler_input, "Ciao, sono Claude. Cosa vuoi sapere?", "Dimmi pure.")


class DomandaHandler(AbstractRequestHandler):
    def can_handle(self, handler_input):
        return any(is_intent_name(n)(handler_input) for n in PREFISSI)

    def handle(self, handler_input):
        intent = handler_input.request_envelope.request.intent
        slot = (intent.slots or {}).get("query")
        if not slot or not slot.value:
            return rispondi(handler_input, "Dimmi la domanda.", "Dimmi pure.")
        domanda = (PREFISSI[intent.name] + " " + slot.value).strip()
        # In ascolto libero anche i comandi possono arrivare come testo.
        if domanda.lower() in STOP:
            return saluta(handler_input)
        if domanda.lower() in DIMENTICA:
            return dimentica(handler_input)
        return elabora(handler_input, domanda)


class ContinuaHandler(AbstractRequestHandler):
    def can_handle(self, handler_input):
        return is_intent_name("ContinuaIntent")(handler_input)

    def handle(self, handler_input):
        return elabora(handler_input, "continua")


class DimenticaHandler(AbstractRequestHandler):
    def can_handle(self, handler_input):
        return is_intent_name("DimenticaIntent")(handler_input)

    def handle(self, handler_input):
        return dimentica(handler_input)


class AiutoHandler(AbstractRequestHandler):
    def can_handle(self, handler_input):
        return any(
            is_intent_name(n)(handler_input)
            for n in ("AMAZON.HelpIntent", "AMAZON.FallbackIntent")
        )

    def handle(self, handler_input):
        return rispondi(
            handler_input,
            "Inizia la frase con chiedi, dimmi o spiegami. "
            "Di' cerca per una ricerca sul web, dimentica tutto per azzerare la memoria, "
            "stop per uscire.",
            "Dimmi pure.",
        )


class StopHandler(AbstractRequestHandler):
    def can_handle(self, handler_input):
        return any(
            is_intent_name(n)(handler_input)
            for n in ("AMAZON.StopIntent", "AMAZON.CancelIntent", "AMAZON.NavigateHomeIntent")
        )

    def handle(self, handler_input):
        return saluta(handler_input)


class FineSessioneHandler(AbstractRequestHandler):
    def can_handle(self, handler_input):
        return is_request_type("SessionEndedRequest")(handler_input)

    def handle(self, handler_input):
        return handler_input.response_builder.response


class ErroreHandler(AbstractExceptionHandler):
    def can_handle(self, handler_input, exception):
        return True

    def handle(self, handler_input, exception):
        logger.error(exception, exc_info=True)
        return (
            handler_input.response_builder.speak("Si è verificato un errore. Riprova.")
            .set_should_end_session(True)
            .response
        )


sb = SkillBuilder()
for h in (
    AvvioHandler,
    DomandaHandler,
    ContinuaHandler,
    DimenticaHandler,
    AiutoHandler,
    StopHandler,
    FineSessioneHandler,
):
    sb.add_request_handler(h())
sb.add_exception_handler(ErroreHandler())
lambda_handler = sb.lambda_handler()

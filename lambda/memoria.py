"""Memoria permanente nella tabella DynamoDB inclusa nelle skill Alexa-hosted."""
import json
import logging
import os

logger = logging.getLogger(__name__)
_locale = {}  # usata solo se la tabella non e' disponibile
_tabella = None


def _apri():
    global _tabella
    nome = os.environ.get("DYNAMODB_PERSISTENCE_TABLE_NAME")
    if _tabella is None and nome:
        import boto3
        from botocore.config import Config

        _tabella = boto3.resource(
            "dynamodb",
            region_name=os.environ.get("DYNAMODB_PERSISTENCE_REGION"),
            config=Config(connect_timeout=1, read_timeout=1, retries={"max_attempts": 1}),
        ).Table(nome)
    return _tabella


def leggi(utente):
    try:
        t = _apri()
        testo = (
            t.get_item(Key={"id": utente}).get("Item", {}).get("dati")
            if t
            else _locale.get(utente)
        )
        if testo:
            return json.loads(testo)
    except Exception:
        logger.exception("Lettura memoria non riuscita")
    return {"messaggi": [], "sospeso": None}


def scrivi(utente, dati):
    """Restituisce False se il salvataggio non riesce."""
    testo = json.dumps(dati, ensure_ascii=False)
    try:
        t = _apri()
        if t:
            t.put_item(Item={"id": utente, "dati": testo})
        else:
            _locale[utente] = testo
        return True
    except Exception:
        logger.exception("Salvataggio memoria non riuscito")
        return False

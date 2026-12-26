# La chiave va inserita SOLO nella scheda "Code" della console Alexa,
# dopo l'importazione. Mai nel repository GitHub, che e' pubblico.
ANTHROPIC_API_KEY = "INSERISCI_QUI_LA_CHIAVE"

MODEL = "claude-sonnet-5-6"  # piu' veloce ed economico: "claude-haiku-5-5"
IMPEGNO = "low"              # low, medium o high: piu' alto = piu' lento e costoso
MAX_TOKENS = 1500            # comprende anche il ragionamento interno
MAX_MESSAGGI = 20      # memoria: ultimi 10 scambi (numero pari)
TEMPO_MASSIMO = 6.0    # secondi; Alexa chiude la richiesta dopo circa 8

# Citta' usata per le ricerche ("" = solo Italia), es. "Milano"
CITTA = ""

ISTRUZIONI = (
    "Sei Claude e rispondi a voce tramite un altoparlante Echo. "
    "Rispondi in italiano, in modo diretto, con due o tre frasi al massimo; "
    "meno se la domanda è semplice. "
    "Niente elenchi, markdown, emoji, link o simboli. "
    "Rispondi subito, ragionando il minimo indispensabile. "
    "Il testo arriva dal riconoscimento vocale: interpreta gli errori evidenti. "
    "Se servono dati aggiornati e non hai risultati di ricerca, "
    "di' all'utente di ripetere la domanda iniziando con 'cerca'."
)

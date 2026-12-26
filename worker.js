// Claudio: skill Alexa privata che risponde con Claude. Gira su Cloudflare Workers.
// Impostazioni del Worker: flag nodejs_compat, database D1 collegato come DB,
// variabile SKILL_ID, segreto ANTHROPIC_API_KEY, variabili FAMIGLIA* (facoltative: dati di casa).
// Mai scrivere chiavi o dati personali in questo file.
import { X509Certificate, createVerify } from "node:crypto";

const CONFIG = {
  modello: "claude-sonnet-5-6",
  impegno: "low", // low, medium, high: più alto = più lento e costoso
  maxToken: 1500, // comprende il ragionamento interno
  maxMessaggi: 20, // memoria: ultimi 10 scambi (numero pari)
  attesaMs: 6000, // Alexa chiude la richiesta dopo circa 8 secondi
  citta: "", // per le ricerche locali; "" = solo Italia
  istruzioni:
    "Sei Claude e rispondi a voce tramite un altoparlante Echo. " +
    "Rispondi in italiano, in modo diretto, con due o tre frasi al massimo; meno se la domanda è semplice. " +
    "Niente elenchi, markdown, emoji, link o simboli. " +
    "Rispondi subito, ragionando il minimo indispensabile. " +
    "Il testo arriva dal riconoscimento vocale: interpreta gli errori evidenti. " +
    "Se servono dati aggiornati e non hai risultati di ricerca, di' all'utente di ripetere la domanda iniziando con 'cerca'.",
};

// Primo soccorso: indicazioni basate sulle linee guida ERC/IRC. Non sostituisce il 112.
const PROTOCOLLO = `EMERGENZE. Se qualcuno sta male, si è fatto male o c'è un pericolo, segui queste regole, che valgono più di quelle sullo stile.
Se può essere grave o non sei sicura, la prima frase è: chiamate subito il 112 in vivavoce, con l'indirizzo se lo conosci. Tu non puoi telefonare. Poi di' la cosa più urgente da fare e fai UNA sola domanda, la più importante. Non far aspettare la chiamata per rispondere alle tue domande e ricorda che le istruzioni dell'operatore vengono prima delle tue. Frasi cortissime e calme. A ogni risposta dai il passo successivo. Non fare diagnosi, non rassicurare senza motivo, non consigliare farmaci o dosi: per quelli rimanda a 112, medico o farmacista.
Domande e azioni per situazione:
- Non risponde: respira normalmente? Se no o respira a scatti: sdraiato sulla schiena, massaggio cardiaco al centro del petto, forte e veloce, circa due volte al secondo, senza fermarsi, e mandate a prendere un defibrillatore. Se respira: mettetelo su un fianco, salvo sospetto trauma, e controllate il respiro.
- Soffoca: riesce a tossire o parlare? Se sì, fatelo tossire. Se no: fino a 5 colpi forti tra le scapole, poi fino a 5 compressioni addominali, alternando. Sotto un anno di età mai compressioni addominali: 5 colpi sulla schiena e 5 compressioni al centro del petto. Se perde conoscenza, massaggio cardiaco.
- Possibile ictus (bocca storta, braccio debole, parla male): a che ora è iniziato? Annotate l'ora, non date cibo, acqua o farmaci.
- Dolore al petto o fatica a respirare: da quanto dura? Fermo e seduto comodo, non deve guidare.
- Sangue che non si ferma: da dove esce e quanto? Premete forte e senza mollare con un panno pulito. Non togliete oggetti conficcati.
- Caduta, soprattutto di un anziano: è cosciente? Ha battuto la testa? Dove ha male e riesce a muoversi? Prende anticoagulanti? Non sollevatelo se ha male a collo, schiena o anca; tenetelo al caldo. Testa battuta con anticoagulanti, vomito, sonnolenza o confusione: 112.
- Bambino: quanti anni ha, è sveglio e reagisce come al solito, respira bene?
- Ustione: quanto è grande e dove? Acqua corrente fresca per almeno 20 minuti, niente ghiaccio, olio o dentifricio, non staccate i vestiti attaccati. 112 se estesa, profonda, su viso, mani o genitali, o se è un bambino piccolo.
- Ha ingerito qualcosa di tossico: cosa, quanto e quando? Non fatelo vomitare e non dategli da bere. Se sta male 112, altrimenti Centro antiveleni di Pavia, 0382 24444, attivo giorno e notte. Tenete la confezione in mano.
- Convulsioni: da quanti minuti? Allontanate gli oggetti, non tenetelo fermo e non mettetegli niente in bocca, poi su un fianco.
- Reazione allergica con gonfiore a viso o gola, o respiro difficile: ha un autoiniettore di adrenalina prescritto? Se sì, usatelo subito come indicato.
- Scossa elettrica: è ancora a contatto? Non toccatelo prima di aver staccato la corrente.
- Odore di gas o allarme monossido: siete tutti fuori? Uscite subito, senza toccare interruttori o accendere fiamme, e chiamate da fuori.
- Incendio: siete tutti fuori? Uscite, chiudete le porte, non tornate indietro. Olio in fiamme: mai acqua, spegnete il fornello e coprite solo se è sicuro.
- Terremoto: durante la scossa riparatevi sotto un tavolo robusto o vicino a un muro portante, lontano dai vetri. Dopo: qualcuno è ferito, sentite gas? Uscite dalle scale.
- Minaccia, violenza o qualcuno in casa: siete al sicuro ora? Allontanatevi, se possibile, e chiamate il 112. Frasi brevissime.
- Qualcuno dice di volersi fare del male o non voler più vivere: ascolta con calore e senza giudicare, chiedi se è in pericolo adesso e se c'è qualcuno vicino. Non va lasciato solo. Se il pericolo è immediato, 112.
- Problema non urgente: da quando, quanti anni ha, ha febbre? Suggerisci il medico di famiglia o il 116117, e di' quali segnali richiedono il 112.
- Animale ferito o intossicato: cosa è successo e respira bene? Chiamate subito il veterinario o una clinica veterinaria aperta.`;
// Usato solo se Claude tarda o non risponde: Alexa deve comunque indicare il 112.
const EMERGENZA =
  /\b(112|118|emergenza|aiuto|ambulanza|soccors\w*|non (si )?(respira|risponde|sveglia|muove)|respira male|soffoc\w*|svenut\w*|incoscient\w*|cadut\w*|sangu\w*|infarto|ictus|convulsion\w*|avvelen\w*|ingerit\w*|ustion\w*|bruciat\w*|incendio|fuoco|fumo|gas|monossido|scossa|terremoto|ferit\w*|dolore al petto|male al petto|ladr\w*|suicid\w*|morire|farla finita)(?![\wàèéìòù])/i;
const CHIAMA_112 = "Se è un'emergenza chiamate subito il 112, in vivavoce. ";

// Alexa consegna solo il testo dopo la parola iniziale: qui la si ripristina.
const PREFISSI = {
  ChiediIntent: "", CercaIntent: "cerca", SeIntent: "se", CosaIntent: "cosa", ComeIntent: "come",
  PercheIntent: "perché", QuandoIntent: "quando", DoveIntent: "dove", ChiIntent: "chi",
  QualeIntent: "quale", QuantoIntent: "quanto",
};
const CONTINUA = ["continua", "vai avanti", "prosegui", "sì continua"];
const DIMENTICA = ["dimentica tutto", "cancella la memoria", "ricomincia da capo"];
const STOP = ["stop", "basta", "esci", "fermati", "no grazie"];
const SEGUITO = "Vuoi chiedermi altro?";
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") return new Response("Claudio è attivo.");
    const testo = await request.text();
    let corpo;
    try {
      await verificaFirma(request, testo);
      corpo = JSON.parse(testo);
      const eta = Math.abs(Date.now() - Date.parse(corpo.request.timestamp));
      if (!(eta <= 150000)) throw new Error("richiesta scaduta");
      const app = corpo.context.System.application.applicationId;
      if (!env.SKILL_ID || app !== env.SKILL_ID) throw new Error("SKILL_ID diverso");
    } catch (e) {
      console.error("Richiesta rifiutata:", e.message);
      return new Response("Richiesta non valida", { status: 400 });
    }
    let risposta;
    try {
      risposta = await gestisci(corpo, env, ctx);
    } catch (e) {
      console.error("Errore:", e.stack);
      risposta = chiudi("Si è verificato un errore. Riprova.");
    }
    return Response.json(risposta);
  },
};

// ---------- Risposte per Alexa ----------
const ssml = (t) => ({
  type: "SSML",
  ssml: "<speak>" + t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</speak>",
});

function parla(testo, invito = SEGUITO) {
  return {
    version: "1.0",
    response: {
      outputSpeech: ssml(testo),
      reprompt: { outputSpeech: ssml(invito) },
      directives: [{
        type: "Dialog.ElicitSlot",
        slotToElicit: "query",
        updatedIntent: {
          name: "ChiediIntent",
          confirmationStatus: "NONE",
          slots: { query: { name: "query", confirmationStatus: "NONE" } },
        },
      }],
      shouldEndSession: false,
    },
  };
}
const chiudi = (testo) => ({
  version: "1.0",
  response: { outputSpeech: ssml(testo), shouldEndSession: true },
});

async function gestisci(corpo, env, ctx) {
  const { request } = corpo;
  if (request.type === "LaunchRequest") return parla("Ciao, sono Claude. Cosa vuoi sapere?", "Dimmi pure.");
  if (request.type !== "IntentRequest") return { version: "1.0", response: {} };

  const utente = corpo.context.System.user.userId;
  const nome = request.intent.name;
  if (["AMAZON.StopIntent", "AMAZON.CancelIntent", "AMAZON.NavigateHomeIntent"].includes(nome)) return chiudi("A presto.");
  if (nome === "ContinuaIntent") return elabora("continua", utente, corpo, env, ctx);
  if (nome === "DimenticaIntent") return dimentica(utente, env);
  if (nome in PREFISSI) {
    const valore = request.intent.slots?.query?.value;
    if (!valore) return parla("Dimmi la domanda.", "Dimmi pure.");
    const domanda = (PREFISSI[nome] + " " + valore).trim();
    // In ascolto libero anche i comandi possono arrivare come testo.
    const d = domanda.toLowerCase();
    if (STOP.includes(d)) return chiudi("A presto.");
    if (DIMENTICA.includes(d)) return dimentica(utente, env);
    return elabora(domanda, utente, corpo, env, ctx);
  }
  return parla(
    "Inizia la frase con chiedi, dimmi o spiegami. Di' cerca per una ricerca sul web, " +
      "dimentica tutto per azzerare la memoria, stop per uscire.",
    "Dimmi pure.",
  );
}

// ---------- Memoria (database D1) ----------
// attesa = id della domanda in lavorazione; risposta = testo pronto da leggere.
async function leggi(env, utente) {
  const q = () => env.DB.prepare("SELECT messaggi, attesa, risposta FROM memoria WHERE utente = ?").bind(utente).first();
  let r;
  try {
    r = await q();
  } catch (e) {
    if (!String(e.message).includes("no such table")) throw e;
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS memoria (utente TEXT PRIMARY KEY, messaggi TEXT NOT NULL, attesa TEXT, risposta TEXT)",
    ).run();
    r = null;
  }
  return { messaggi: r ? JSON.parse(r.messaggi) : [], attesa: r?.attesa ?? null, risposta: r?.risposta ?? null };
}
const scrivi = (env, utente, messaggi, attesa = null) =>
  env.DB.prepare("INSERT OR REPLACE INTO memoria (utente, messaggi, attesa, risposta) VALUES (?, ?, ?, NULL)")
    .bind(utente, JSON.stringify(messaggi), attesa).run();

async function dimentica(utente, env) {
  await leggi(env, utente); // crea la tabella se manca
  await env.DB.prepare("DELETE FROM memoria WHERE utente = ?").bind(utente).run();
  return parla("Fatto, ho dimenticato tutto.");
}

// ---------- Domande ----------
async function elabora(domanda, utente, corpo, env, ctx) {
  const scadenza = Date.now() + CONFIG.attesaMs;
  let stato = await leggi(env, utente);

  if (CONTINUA.includes(domanda.toLowerCase())) {
    if (stato.attesa) {
      while (!stato.risposta && Date.now() < scadenza) {
        await pausa(400);
        stato = await leggi(env, utente);
      }
      if (!stato.risposta) return parla("Ancora un momento. Di' continua.", "Di' continua per la risposta.");
      await scrivi(env, utente, stato.messaggi);
      return parla(stato.risposta);
    }
    if (!stato.messaggi.length) return parla("Non c'è niente da continuare. Dimmi pure.");
  }

  const urgente = EMERGENZA.test(domanda);
  const ricerca = /^cerca\s/i.test(domanda);
  if (ricerca) ctx.waitUntil(annuncia(corpo, "Cerco."));

  const id = corpo.request.requestId;
  const lavoro = chiediAClaude([...stato.messaggi, { role: "user", content: domanda }], ricerca, env);
  const esito = await Promise.race([lavoro, pausa((urgente ? Math.min(CONFIG.attesaMs, 4000) : CONFIG.attesaMs) + scadenza - CONFIG.attesaMs - Date.now()).then(() => null)]);
  const nuovi = (e) =>
    e.ok
      ? [...stato.messaggi, { role: "user", content: domanda }, { role: "assistant", content: e.memoria }].slice(-CONFIG.maxMessaggi)
      : stato.messaggi;

  if (esito) {
    if (esito.ok) await scrivi(env, utente, nuovi(esito));
    return parla((urgente && !esito.ok ? CHIAMA_112 : "") + esito.testo);
  }

  // Tempo scaduto: Claude finisce in sottofondo e la risposta si legge con "continua".
  await scrivi(env, utente, stato.messaggi, id);
  ctx.waitUntil(
    lavoro.then((e) =>
      env.DB.prepare("UPDATE memoria SET messaggi = ?, risposta = ? WHERE utente = ? AND attesa = ?")
        .bind(JSON.stringify(nuovi(e)), e.testo, utente, id).run(),
    ),
  );
  return parla((urgente ? CHIAMA_112 : "") + "Ci sto ancora lavorando. Di' continua.", "Di' continua per la risposta.");
}

/** Non genera mai eccezioni: in caso di errore restituisce ok = false e una frase da leggere. */
async function chiediAClaude(messaggi, ricerca, env) {
  const errore = (testo) => ({ ok: false, testo });
  if (!env.ANTHROPIC_API_KEY) return errore("Manca la chiave API.");
  const casa = Object.keys(env).filter((k) => k.startsWith("FAMIGLIA")).sort().map((k) => "\n\n" + env[k]).join("");
  const oggi = new Date().toLocaleDateString("it-IT", { timeZone: "Europe/Rome", dateStyle: "full" });
  const dati = {
    model: CONFIG.modello,
    max_tokens: CONFIG.maxToken,
    system: CONFIG.istruzioni + " Oggi è " + oggi + ".\n\n" + PROTOCOLLO + casa,
    output_config: { effort: CONFIG.impegno },
    messages: messaggi,
  };
  if (ricerca) {
    const luogo = { type: "approximate", country: "IT", timezone: "Europe/Rome" };
    if (CONFIG.citta) luogo.city = CONFIG.citta;
    dati.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 1, user_location: luogo }];
  }
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(dati),
      signal: AbortSignal.timeout(28000),
    });
    if (!r.ok) {
      console.error("Errore API", r.status, (await r.text()).slice(0, 500));
      if (r.status === 401) return errore("La chiave API non è valida.");
      if (r.status === 429) return errore("Hai raggiunto il limite di richieste. Riprova tra poco.");
      if (r.status === 529) return errore("Claude è sovraccarico. Riprova tra poco.");
      return errore("Claude ha restituito un errore. Controlla il credito.");
    }
    const m = await r.json();
    // Prima dei risultati c'è solo l'annuncio della ricerca: non va letto.
    const ultimo = m.content.findLastIndex((b) => b.type === "web_search_tool_result");
    const testo = m.content.slice(ultimo + 1).filter((b) => b.type === "text").map((b) => b.text).join("")
      .replace(/[*_#`]+/g, "").replace(/\s+/g, " ").trim().slice(0, 6000);
    if (!testo) return errore("Non ho ricevuto una risposta. Riprova.");
    return { ok: true, memoria: testo, testo: m.stop_reason === "max_tokens" ? testo + "... Se vuoi il resto, di' continua." : testo };
  } catch (e) {
    console.error("Errore di rete:", e.message);
    return errore("Non riesco a collegarmi a Claude. Riprova.");
  }
}

/** Fa dire subito una frase ad Alexa mentre la ricerca è in corso. */
async function annuncia(corpo, testo) {
  try {
    const { apiEndpoint, apiAccessToken } = corpo.context.System;
    await fetch(apiEndpoint + "/v1/directives", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + apiAccessToken },
      body: JSON.stringify({
        header: { requestId: corpo.request.requestId },
        directive: { type: "VoicePlayer.Speak", speech: testo },
      }),
    });
  } catch (e) {
    console.warn("Annuncio non riuscito:", e.message);
  }
}

// ---------- Firma: accetta solo richieste inviate da Alexa ----------
const certificati = new Map();

async function verificaFirma(request, testo) {
  const url = new URL(request.headers.get("signaturecertchainurl") ?? "");
  const firma = request.headers.get("signature-256");
  if (
    !firma || url.protocol !== "https:" || url.hostname !== "s3.amazonaws.com" ||
    (url.port && url.port !== "443") || !url.pathname.startsWith("/echo.api/")
  ) throw new Error("intestazioni di firma non valide");

  let catena = certificati.get(url.href);
  if (!catena) {
    const r = await fetch(url.href);
    if (!r.ok) throw new Error("certificato non disponibile");
    catena = ((await r.text()).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [])
      .map((p) => new X509Certificate(p));
    if (!catena.length) throw new Error("certificato assente");
    for (let i = 0; i + 1 < catena.length; i++) {
      if (!catena[i].checkIssued(catena[i + 1]) || !catena[i].verify(catena[i + 1].publicKey)) throw new Error("catena non valida");
    }
    if (!(catena[0].subjectAltName ?? "").split(", ").includes("DNS:echo-api.amazon.com")) throw new Error("dominio non valido");
    certificati.set(url.href, catena);
  }
  const ora = Date.now();
  if (catena.some((c) => ora < Date.parse(c.validFrom) || ora > Date.parse(c.validTo))) throw new Error("certificato scaduto");
  if (!createVerify("RSA-SHA256").update(testo).verify(catena[0].publicKey, firma, "base64")) throw new Error("firma errata");
}

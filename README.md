# Claude su Alexa (italiano)

Skill privata e non ufficiale: "Alexa, chiedi a claudio ..." oppure "Alexa, apri claudio".

- `worker.js`: il programma, su Cloudflare Workers (flag `nodejs_compat`, database D1 `DB`, variabile `SKILL_ID`, segreto `ANTHROPIC_API_KEY`).
- `skill-package/interactionModels/custom/it-IT.json`: le frasi, da incollare nel JSON Editor della console Alexa.

La chiave API va inserita solo come segreto su Cloudflare, mai in questo repository pubblico.

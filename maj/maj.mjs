// Mise à jour automatique de la page Compétition à partir des données de l'AFTT.
// Lancement à la main : node maj/maj.mjs   (Node 20 ou plus récent)
//
// Le programme ne remplace que ce qui se trouve entre les repères
// <!-- maj:nom --> et <!-- /maj:nom --> : le reste des pages peut être modifié librement.
// Si l'AFTT ne répond pas, il s'arrête sans toucher aux pages.

import { readFile, writeFile } from 'node:fs/promises';

const CLUB = 'H290';
const NOM = 'Bon-Secours';
const SEMAINES = 22;
const PORTAIL = 'https://data.aftt.be/interclubs/rankings.php';
const API = 'https://api.aftt.be/';
const DOSSIER = new URL('../', import.meta.url);

// Numéros des divisions sur resultats.aftt.be (saison 2026-2027), pour les liens.
// Une division absente de cette liste reçoit un lien vers le portail AFTT.
const LIENS = {
    'Super Division - Hommes': '9695',
    'Division 3C - National - Hommes': '9501_A',
    'Division 1A - Prov. Hainaut - Hommes': '9617_B',
    'Division 2A - Prov. Hainaut - Hommes': '9619_C',
    'Division 2B - Prov. Hainaut - Hommes': '9620_D',
    'Division 3B - Prov. Hainaut - Hommes': '9624_E',
    'Division 4A - Prov. Hainaut - Hommes': '9629_F',
    'Division 4B - Prov. Hainaut - Hommes': '9630_G',
    'Division 4C - Prov. Hainaut - Hommes': '9631_H',
    'Division 5C - Prov. Hainaut - Hommes': '9641_I',
    'Division 5D - Prov. Hainaut - Hommes': '9642_J',
    'Division 6G - Prov. Hainaut - Hommes': '9659_K',
    'Division 6D - Prov. Hainaut - Hommes': '9656_L',
    'Division 6F - Prov. Hainaut - Hommes': '9658_M',
    'Division 2A - Prov. Hainaut - Dames': '9675_A',
};

// Week-ends des 22 semaines en provinciale messieurs, saison 2026-2027 seulement.
const SAISON_WEEKENDS = '2026-2027';
const WEEKENDS = ['19 sept.', '26 sept.', '3 oct.', '10 oct.', '17 oct.', '31 oct.', '7 nov.', '14 nov.',
    '28 nov.', '5 déc.', '12 déc.', '16 janv.', '23 janv.', '30 janv.', '13 févr.', '20 févr.', '6 mars',
    '13 mars', '27 mars', '10 avr.', '17 avr.', '24 avr.'];

const NOMBRES = ['Zéro', 'Une', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six', 'Sept', 'Huit', 'Neuf', 'Dix', 'Onze',
    'Douze', 'Treize', 'Quatorze', 'Quinze', 'Seize', 'Dix-sept', 'Dix-huit', 'Dix-neuf', 'Vingt'];

/* ---------- Lecture des données ---------- */

const decoder = (s) => s.replace(/&#0*39;|&apos;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&eacute;/g, 'é')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const texte = (h) => decoder(h.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const proteger = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Lit une page du portail : une entrée par division, avec classement et rencontres. */
export function lirePage(html) {
    return html.split(/<div class="card-header/).slice(1).map((carte) => {
        const titre = texte(carte.slice(carte.indexOf('>') + 1, carte.indexOf('</div>'))).replace(/^SUPER HEREN - /, '');
        const tables = [...carte.matchAll(/<table[\s\S]*?<\/table>/g)].map(([t]) =>
            [...t.matchAll(/<tr[\s\S]*?<\/tr>/g)].map(([r]) => [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => texte(c[1])))
                .filter((r) => r.length));
        return {
            titre,
            classement: (tables[0] || []).filter((r) => r.length >= 8).map((r) => ({
                equipe: r[1], j: +r[2], v: +r[3], d: +r[4], n: +r[5], pts: +r[7],
            })),
            rencontres: (tables[1] || []).filter((r) => r.length >= 3).map((r) => ({ dom: r[0], score: r[1], ext: r[2] })),
        };
    }).filter((d) => d.classement.length);
}

async function semaine(numero) {
    for (let essai = 1; ; essai++) {
        try {
            const rep = await fetch(PORTAIL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'site La Palette Bon-Secours H290 (mise a jour)' },
                body: `indice=${CLUB}&semaine=${numero}`,
                signal: AbortSignal.timeout(30000),
            });
            if (!rep.ok) throw new Error(`HTTP ${rep.status}`);
            return lirePage(await rep.text());
        } catch (e) {
            if (essai === 3) throw new Error(`AFTT, semaine ${numero} : ${e.message}`);
            await new Promise((ok) => setTimeout(ok, 5000 * essai));
        }
    }
}

const estNous = (nom) => nom.includes(NOM);

/** Dates et heures exactes, par l'API de l'AFTT. Facultatif : sans réponse, on affiche les week-ends. */
async function lireDates() {
    const dates = {};
    try {
        const rep = await fetch(API, {
            method: 'POST',
            headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '"GetMatches"' },
            body: `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetMatchesRequest xmlns="http://api.frenoy.net/TabTAPI"><Club>${CLUB}</Club></GetMatchesRequest></s:Body></s:Envelope>`,
            signal: AbortSignal.timeout(30000),
        });
        if (!rep.ok) throw new Error(`HTTP ${rep.status}`);
        const xml = (await rep.text()).replace(/<(\/?)[\w-]+:/g, '<$1');
        for (const [, m] of xml.matchAll(/<TeamMatchesEntries>([\s\S]*?)<\/TeamMatchesEntries>/g)) {
            const champ = (n) => decoder((m.match(new RegExp(`<${n}>([^<]*)</${n}>`)) || [, ''])[1]);
            if (champ('Date')) dates[`${+champ('WeekName')}|${champ('HomeTeam')}|${champ('AwayTeam')}`] = { jour: champ('Date'), heure: champ('Time').slice(0, 5) };
        }
        console.log(`Dates exactes : ${Object.keys(dates).length} rencontres.`);
    } catch (e) {
        console.warn(`Dates exactes indisponibles (${e.cause?.code || e.message}) : affichage par week-end.`);
    }
    return dates;
}

/** Rassemble les semaines en une liste d'équipes du club. */
export function assembler(pages, dates = {}) {
    // Une division peut avoir moins de semaines que les autres (la Superdivision s'arrête
    // plus tôt) : on garde pour chacune son classement le plus récent.
    const dernieres = new Map();
    for (const page of pages) for (const d of page) dernieres.set(d.titre, d);
    const equipes = [...dernieres.values()].map((d) => {
        const rang = d.classement.findIndex((l) => estNous(l.equipe));
        if (rang < 0) return null;
        const lettre = (d.classement[rang].equipe.match(/ ([A-Z])(?: \(fg\))?$/) || [, ''])[1];
        const dames = /Dames/.test(d.titre);
        const [, code, niveau] = d.titre.match(/^Division (\S+) - (\S+)/) || [];
        return {
            titre: d.titre, classement: d.classement, rang: rang + 1, pts: d.classement[rang].pts, dames, matchs: [],
            nom: lettre ? `Palette ${NOM} ${lettre}${dames ? ' (Dames)' : ''}` : 'Équipe première',
            slug: lettre ? `${dames ? 'dames' : 'equipe'}-${lettre.toLowerCase()}` : 'equipe-premiere',
            court: code ? `${niveau === 'National' ? 'Nat.' : 'Div.'} ${code}` : 'Superdivision',
            ancre: 'division-' + (LIENS[d.titre] || d.titre).toLowerCase().replace(/_.*/, '').replace(/[^a-z0-9]+/g, '-'),
        };
    }).filter(Boolean);
    let derniere = 0;
    pages.forEach((page, i) => page.forEach((d) => {
        const eq = equipes.find((e) => e.titre === d.titre);
        for (const r of d.rencontres.filter((x) => estNous(x.dom) || estNous(x.ext))) {
            const s = r.score.match(/^(\d+)-(\d+)/);
            const type = /fg/.test(r.score) ? 'fg' : /^Bye/i.test(r.dom) || /^Bye/i.test(r.ext) ? 'bye' : s ? 'joue' : 'avenir';
            if (type === 'joue') derniere = Math.max(derniere, i + 1);
            eq?.matchs.push({ ...r, semaine: i + 1, type, a: s && +s[1], b: s && +s[2], forfait: /ff/.test(r.score), date: dates[`${i + 1}|${r.dom}|${r.ext}`] });
        }
    }));
    for (const e of equipes) for (const m of e.matchs) m.passe = m.type === 'joue' || (m.type !== 'avenir' && m.semaine <= derniere);
    return equipes;
}

/* ---------- Écriture du HTML ---------- */

const rang = (n) => (n === 1 ? '1<sup>er</sup>' : `${n}<sup>e</sup>`);
const cat = (e) => (e.dames ? 'dames' : 'hommes');
const jourMois = new Intl.DateTimeFormat('fr-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function dateMatch(e, m, saison) {
    if (m.date) return jourMois.format(new Date(m.date.jour + 'T00:00:00Z')) + (/^(00:00)?$/.test(m.date.heure) ? '' : ` · ${m.date.heure}`);
    if (saison === SAISON_WEEKENDS && /Prov\. Hainaut - Hommes/.test(e.titre)) return `Week-end du ${WEEKENDS[m.semaine - 1]}`;
    return `Semaine ${m.semaine}`;
}

function rencontre(e, m, saison) {
    const club = (n) => (estNous(n) ? `<span class="nous">${proteger(n)}</span>` : `<span>${m.type === 'bye' ? 'Exempt' : proteger(n)}</span>`);
    let score = `<span class="score">${{ fg: 'Forfait général', bye: 'Pas de match', avenir: 'À jouer' }[m.type]}</span>`;
    if (m.type === 'joue') {
        const ecart = estNous(m.dom) ? m.a - m.b : m.b - m.a;
        const [classe, mot] = ecart > 0 ? ['victoire', 'Victoire'] : ecart < 0 ? ['defaite', 'Défaite'] : ['nul', 'Match nul'];
        score = `<strong class="score ${classe}">${m.a}–${m.b}${m.forfait ? ' <small>forfait</small>' : ''}<span class="lecture-seule"> (${mot})</span></strong>`;
    }
    const [g, d] = m.type === 'bye' && !estNous(m.dom) ? [m.ext, m.dom] : [m.dom, m.ext];
    return `
            <li class="rencontre ${m.passe ? 'passe' : 'a-venir'}"><span class="date">${dateMatch(e, m, saison)}</span>${club(g)}${score}${club(d)}<span class="semaine">Sem. ${String(m.semaine).padStart(2, '0')}</span></li>`;
}

export function zones(equipes, maintenant = new Date()) {
    const an = maintenant.getFullYear() - (maintenant.getMonth() < 6 ? 1 : 0);
    const saison = `${an}-${an + 1}`;
    const maj = new Intl.DateTimeFormat('fr-BE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Brussels' }).format(maintenant);
    return {
        saison,
        titre: `${NOMBRES[equipes.length] || equipes.length} équipes en championnat.`,
        chiffres: `
                <li>Équipes : <strong>${equipes.length}</strong></li>
                <li>Sur le podium : <strong>${equipes.filter((e) => e.rang <= 3).length}</strong></li>
                <li>Points : <strong>${equipes.reduce((s, e) => s + e.pts, 0)}</strong></li>
            `,
        source: `Mis à jour le ${maj}. Source : <a href="${PORTAIL}" target="_blank" rel="noopener">AFTT Data</a>.`,
        equipes: equipes.map((e) => `
                    <tr class="ligne-${cat(e)}">
                        <th scope="row">${e.nom}</th>
                        <td class="col-division"><a href="#${e.ancre}">${proteger(e.titre)}</a></td>
                        <td class="col-position">${rang(e.rang)}</td>
                        <td class="col-points">${e.pts}<span> points</span></td>
                        <td class="col-lien"><a href="#${e.slug}">Calendrier →</a></td>
                    </tr>`).join('') + '\n                ',
        divisions: equipes.map((e) => `
            <article class="division ligne-${cat(e)}" id="${e.ancre}">
                <h3>${proteger(e.titre)}</h3>
                <table>
                    <thead>
                    <tr><th scope="col">#</th><th scope="col">Équipe</th><th scope="col"><abbr title="Matchs joués">J</abbr></th><th scope="col"><abbr title="Victoires">V</abbr></th><th scope="col"><abbr title="Matchs nuls">N</abbr></th><th scope="col"><abbr title="Défaites">D</abbr></th><th scope="col"><abbr title="Points">Pts</abbr></th></tr>
                    </thead>
                    <tbody>${e.classement.map((l, i) => {
            const nom = proteger(l.equipe).replace(' (fg)', ' <small>(forfait général)</small>');
            return `
                    <tr${estNous(l.equipe) ? ' class="notre-equipe"' : ''}><td>${i + 1}</td><th scope="row">${estNous(l.equipe) ? `<a href="#${e.slug}">${nom}</a>` : nom}</th><td>${l.j}</td><td>${l.v}</td><td>${l.n}</td><td>${l.d}</td><td><strong>${l.pts}</strong></td></tr>`;
        }).join('')}
                    </tbody>
                </table>
            </article>`).join('') + '\n        ',
        cartes: equipes.map((e) => `
            <a class="carte-equipe" href="#${e.slug}">
                <strong>${e.nom}</strong>
                <span>${e.court} · ${e.dames ? 'Dames' : 'Messieurs'} · ${rang(e.rang)}</span>
            </a>`).join('') + '\n        ',
        calendriers: equipes.map((e) => `
    <article class="calendrier-equipe" id="${e.slug}">
        <h2>Calendrier — ${e.nom}</h2>
        <p class="resume">${proteger(e.titre)} · ${rang(e.rang)} · ${e.pts} points</p>
        <div class="barre-filtres">
            <div class="filtres">
                <label for="matchs-tous">Tous les matchs</label>
                <label for="matchs-passes">Matchs passés</label>
                <label for="matchs-venir">Matchs à venir</label>
            </div>
            <a class="lien-retour" href="#choix-equipe">← Retour aux équipes</a>
        </div>
        <ul class="rencontres">${e.matchs.map((m) => rencontre(e, m, saison)).join('')}
        </ul>${e.matchs.some((m) => !m.passe) ? '' : '\n        <p class="aide">Aucune autre rencontre publiée par l’AFTT pour le moment.</p>'}
        <p class="source">Feuilles de match et détails : <a href="${LIENS[e.titre] ? `https://resultats.aftt.be/index.php?type=3&amp;div_id=${LIENS[e.titre]}` : PORTAIL}" target="_blank" rel="noopener">page AFTT de l’équipe</a>.</p>
    </article>`).join('') + '\n    ',
    };
}

async function principal() {
    const pages = [];
    for (let s = 1; s <= SEMAINES; s++) {
        pages.push(await semaine(s));
        await new Promise((ok) => setTimeout(ok, 1000));   // on ménage le serveur de l'AFTT
    }
    const equipes = assembler(pages, await lireDates());
    if (!equipes.length || !equipes.some((e) => e.matchs.length)) throw new Error('aucune équipe lue : pages laissées telles quelles');
    const contenu = zones(equipes);
    const resultat = [];
    for (const nom of ['competition.html']) {
        const url = new URL(nom, DOSSIER);
        let vus = 0;
        const page = (await readFile(url, 'utf8')).replace(/\r\n/g, '\n')
            .replace(/(<!-- maj:(\w+) -->)[\s\S]*?(<!-- \/maj:\2 -->)/g, (tout, debut, cle, fin) => {
                if (!(cle in contenu)) return tout;
                vus++;
                return debut + contenu[cle] + fin;
            });
        if (!vus) throw new Error(`aucun repère maj dans ${nom}`);
        resultat.push([url, page.replace(/\n/g, '\r\n')]);
    }
    for (const [url, page] of resultat) await writeFile(url, page);
    console.log(`${equipes.length} équipes mises à jour.`);
}

if (import.meta.url.startsWith('file:') && process.argv[1]?.endsWith('maj.mjs')) {
    principal().catch((e) => { console.error('Échec :', e.message); process.exitCode = 1; });
}

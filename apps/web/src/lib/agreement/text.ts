/**
 * The Volunteer Voice Acting & AI Protection Agreement, as the site shows it and mails it.
 *
 * English is the agreement; a translation sits beside it on its language's pages so an actor
 * understands what they accept, and clause 5 makes English prevail. Browser-safe: the page
 * renders these words and the server hashes the same ones, so the acceptance row proves what
 * was read. Any change to the English is a new version, and everybody accepts again.
 */
import { BASE_LANG, type Lang } from "@/lib/lang";

/** Clause 4's deadline for removing a withdrawn actor's recordings. */
export const REMOVAL_DAYS = 30;

/** Bump on any change to ENGLISH or to how the text is rendered. */
export const AGREEMENT_VERSION = "2026-12-15";

/** The project's side. Its details come from the environment, so no name is kept in the tree. */
export type Creator = { name: string; handle: string; email: string };

/** What the voice actor fills in. */
export type Talent = { legalName: string; creditName: string; email: string };

export type Document = {
  title: string;
  parties: string;
  creatorLine: (creator: Creator) => string;
  talentLine: (talent: Talent) => string;
  sections: { title: string; body: string[] }[];
};

export type Translation = Document & {
  /** Says the translation is for understanding only, in its own language. */
  note: string;
  /**
   * The English version this translation was checked against. One behind AGREEMENT_VERSION is
   * not shown: a stale translation could promise what the binding text no longer does.
   */
  version: string;
};

export const ENGLISH: Document = {
  title: "Volunteer Voice Acting & AI Protection Agreement",
  parties: "Parties",
  creatorLine: (c) => `Creator: ${c.name}, known online as ${c.handle}, reachable at ${c.email}`,
  talentLine: (t) => `Talent: ${t.legalName}, to be credited as ${t.creditName}, reachable at ${t.email}`,
  sections: [
    {
      title: "1. Project & Non-Monetary Terms",
      body: [
        "Creator is developing the fan-made, non-commercial AddOn for the game World of Warcraft, which is titled “Spoken” (“Project”). Talent is volunteering voice acting services for the Project. Both parties agree that this is a non-monetary, passion-driven collaboration: no financial compensation, fees, or royalties are owed to Talent now or in the future, and the Project is not intended for commercial profit.",
      ],
    },
    {
      title: "2. Grant of Rights & Credit",
      body: [
        "By accepting this Agreement, Talent grants Creator a non-exclusive, worldwide, royalty-free license to record, edit, synchronize, and distribute Talent's voice, acting, singing, and recordings thereof (“Performances”) as part of the Project, as well as in trailers, teasers, and promotional materials for the Project. The license for each Performance is granted when Talent uploads it to the Project while this Agreement is in force.",
        "Creator agrees to credit Talent in the Project under the Credit Name listed above, unless Talent asks to remain uncredited.",
      ],
    },
    {
      title: "3. AI Protection",
      body: [
        "For the avoidance of doubt, the rights granted above strictly exclude any artificial intelligence or synthetic media uses. No AI training, voice cloning, synthetic voice generation, or creation of a digital replica of Talent's voice is permitted under this Agreement. Creator agrees not to use, sell, or upload Talent's Performances or recordings to train, develop, or operate any artificial intelligence, machine learning, voice synthesis, or voice cloning system. Any such use requires a separate written agreement with Talent.",
      ],
    },
    {
      title: "4. Dropping Out & Replacement",
      body: [
        "Because this is a flexible, non-commercial project, either party may end Talent's involvement at any time with written notice (including via the email addresses listed above, or the Withdraw button on the Project's agreement page).",
        "If Talent leaves before release: Creator will recast the role and will not use Talent's Performances in the Project.",
        "If Talent leaves after release: Upon written request, Creator will remove and replace Talent's Performances in the next scheduled update (or within 30 days) and remove Talent's name from the credits if requested. Talent understands that Creator cannot recall or delete copies of the program that were already downloaded or distributed prior to that update.",
      ],
    },
    {
      title: "5. Warranties & Language",
      body: [
        "Talent confirms that they are at least 18 years old, that their Performances are original, they have the full right to enter into this Agreement, and their participation does not violate any third-party agreements. In the event of any discrepancy between the English and German versions, the English text shall prevail.",
      ],
    },
    {
      title: "6. Electronic Acceptance",
      body: [
        "Creator offers this Agreement by publishing it on the Project's site. Talent accepts it by confirming it there while signed in to their account. Both parties agree that this electronic acceptance binds them as a signature would. Each party receives a copy by email.",
      ],
    },
  ],
};

/** Only translations a native speaker has checked. A language without one sees English alone. */
const TRANSLATIONS: Partial<Record<Lang, Translation>> = {
  deDE: {
    version: "2026-12-15",
    note: "Diese Übersetzung dient dem Verständnis. Verbindlich ist der englische Text.",
    title: "Vereinbarung über ehrenamtliche Synchronarbeit & KI-Schutz",
    parties: "Vertragsparteien",
    creatorLine: (c) => `Creator: ${c.name}, online bekannt als ${c.handle}, erreichbar unter ${c.email}`,
    talentLine: (t) => `Talent: ${t.legalName}, in den Credits zu nennen als ${t.creditName}, erreichbar unter ${t.email}`,
    sections: [
      {
        title: "1. Projekt & Unentgeltlichkeit",
        body: [
          "Der Creator entwickelt das nicht-kommerzielle AddOn für das Spiel World of Warcraft mit dem Titel „Spoken“ („Projekt“). Das Talent stellt seine/ihre Synchronsprecher-Leistungen ehrenamtlich für das Projekt zur Verfügung. Beide Parteien sind sich einig, dass es sich um eine unentgeltliche Zusammenarbeit aus Leidenschaft handelt: Dem Talent stehen weder jetzt noch in Zukunft finanzielle Vergütungen, Honorare oder Tantiemen zu, und das Projekt ist nicht auf kommerziellen Gewinn ausgerichtet.",
        ],
      },
      {
        title: "2. Rechteeinräumung & Namensnennung",
        body: [
          "Mit der Annahme dieser Vereinbarung räumt das Talent dem Creator ein nicht-exklusives, weltweites, gebührenfreies Nutzungsrecht ein, die Stimme, das Schauspiel, den Gesang und die entsprechenden Aufnahmen des Talents („Darbietungen“) aufzunehmen, zu bearbeiten, zu synchronisieren und als Teil des Projekts sowie in Trailern, Teasern und Werbematerialien für das Projekt zu verbreiten. Das Nutzungsrecht an einer Darbietung wird jeweils eingeräumt, wenn das Talent sie während der Geltung dieser Vereinbarung in das Projekt hochlädt.",
          "Der Creator verpflichtet sich, das Talent unter dem oben genannten Credit-Namen im Projekt zu nennen, sofern das Talent nicht ausdrücklich ungenannt bleiben möchte.",
        ],
      },
      {
        title: "3. KI-Schutz (Künstliche Intelligenz)",
        body: [
          "Zur Klarstellung wird festgehalten, dass die oben eingeräumten Rechte jegliche Nutzung im Zusammenhang mit künstlicher Intelligenz oder synthetischen Medien ausdrücklich ausschließen. Im Rahmen dieser Vereinbarung sind keinerlei KI-Training, Stimmklone (Voice Cloning), synthetische Stimmgenerierung oder die Erstellung einer digitalen Nachbildung der Stimme des Talents gestattet. Der Creator verpflichtet sich, die Darbietungen oder Aufnahmen des Talents nicht zu verwenden, zu verkaufen oder hochzuladen, um Systeme für künstliche Intelligenz, maschinelles Lernen, Sprachsynthese oder Stimmklonen zu trainieren, zu entwickeln oder zu betreiben. Jede derartige Nutzung bedarf einer gesonderten schriftlichen Vereinbarung mit dem Talent.",
        ],
      },
      {
        title: "4. Ausstieg & Neubesetzung",
        body: [
          "Da es sich um ein flexibles, nicht-kommerzielles Projekt handelt, kann jede Partei die Mitwirkung des Talents jederzeit durch schriftliche Mitteilung (einschließlich per E-Mail an die oben genannten Adressen oder über die Schaltfläche „Zurückziehen“ auf der Vereinbarungsseite des Projekts) beenden.",
          "Ausstieg vor Veröffentlichung: Der Creator besetzt die Rolle neu und verwendet die Darbietungen des Talents nicht im Projekt.",
          "Ausstieg nach Veröffentlichung: Auf schriftliche Aufforderung hin wird der Creator die Darbietungen des Talents im nächsten geplanten Update (oder innerhalb von 30 Tagen) entfernen und ersetzen sowie auf Wunsch den Namen des Talents aus den Credits streichen. Das Talent erkennt an, dass der Creator Kopien des Programms, die bereits vor diesem Update heruntergeladen oder verbreitet wurden, nicht zurückrufen oder löschen kann.",
        ],
      },
      {
        title: "5. Zusicherungen & Vertragssprache",
        body: [
          "Das Talent bestätigt, dass er/sie mindestens 18 Jahre alt ist, seine/ihre Darbietungen eigenständig erbracht wurden, er/sie uneingeschränkt berechtigt ist, diese Vereinbarung abzuschließen, und seine/ihre Mitwirkung keine Vereinbarungen mit Dritten verletzt. Bei Abweichungen zwischen der englischen und der deutschen Fassung ist der englische Text maßgeblich.",
        ],
      },
      {
        title: "6. Elektronische Annahme",
        body: [
          "Der Creator bietet diese Vereinbarung durch ihre Veröffentlichung auf der Website des Projekts an. Das Talent nimmt sie an, indem es sie dort angemeldet in seinem Konto bestätigt. Beide Parteien sind sich einig, dass diese elektronische Annahme sie wie eine Unterschrift bindet. Jede Partei erhält eine Kopie per E-Mail.",
        ],
      },
    ],
  },
};

/** The checked, current translation shown beside English on a language's pages, if any. */
export function translationFor(lang: Lang | null | undefined): (Translation & { lang: Lang }) | null {
  if (!lang || lang === BASE_LANG) return null;
  const translation = TRANSLATIONS[lang];
  return translation && translation.version === AGREEMENT_VERSION ? { ...translation, lang } : null;
}

const BLANK = "________________";

/**
 * One language's text with the parties written in: what an acceptance keeps, so its copy can be
 * drawn again after the words in this file have moved on.
 */
export type FilledDoc = {
  title: string;
  /** Only on a translation: that the English binds. */
  note?: string;
  parties: string;
  creator: string;
  talent: string;
  sections: { title: string; body: string[] }[];
};

/** English, then the translation the language's pages show, each with the parties written in. */
export function filledDocs(creator: Creator, lang: Lang | null, talent?: Talent): FilledDoc[] {
  const filled = talent ?? { legalName: BLANK, creditName: BLANK, email: BLANK };
  const translation = translationFor(lang);
  const fill = (doc: Document, note?: string): FilledDoc => ({
    title: doc.title,
    ...(note ? { note } : {}),
    parties: doc.parties,
    creator: doc.creatorLine(creator),
    talent: doc.talentLine(filled),
    sections: doc.sections,
  });
  return [fill(ENGLISH), ...(translation ? [fill(translation, translation.note)] : [])];
}

/** Filled documents as plain text, the binding English first. */
export function docsText(version: string, docs: FilledDoc[]): string {
  return [
    `Version ${version}`,
    ...docs.flatMap((doc, index) => [
      ...(index > 0 ? ["", "----"] : []),
      ...(doc.note ? ["", doc.note] : []),
      "",
      doc.title,
      "",
      doc.parties,
      doc.creator,
      doc.talent,
      ...doc.sections.flatMap((section) => ["", section.title, ...section.body]),
    ]),
  ].join("\n");
}

/**
 * The offer as plain text: what the page shows and what an acceptance's hash is of. The talent
 * stays blank, so the hash does not depend on what the voice actor typed.
 */
export function agreementText(creator: Creator, lang: Lang | null): string {
  return docsText(AGREEMENT_VERSION, filledDocs(creator, lang));
}

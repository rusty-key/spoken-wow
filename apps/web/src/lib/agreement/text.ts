/**
 * The Volunteer Voice Acting & AI Protection Agreement, as the site shows it and mails it.
 *
 * Browser-safe: the page renders these words and the server hashes the same ones, so what a
 * voice actor read is what the acceptance row proves they read. Any change to the words is a
 * new version, and everybody accepts again before their next upload.
 */

/** Bump on any change to SECTIONS or to how the text is rendered. */
export const AGREEMENT_VERSION = "2026-12-15";

export const AGREEMENT_TITLE = {
  en: "Volunteer Voice Acting & AI Protection Agreement",
  de: "Vereinbarung über ehrenamtliche Synchronarbeit & KI-Schutz",
};

/** The project's side. Its details come from the environment, so no name is kept in the tree. */
export type Creator = { name: string; handle: string; email: string };

/** What the voice actor fills in. */
export type Talent = { legalName: string; creditName: string; email: string };

export type Section = { title: { en: string; de: string }; en: string[]; de: string[] };

export const SECTIONS: Section[] = [
  {
    title: { en: "1. Project & Non-Monetary Terms", de: "1. Projekt & Unentgeltlichkeit" },
    en: [
      "Creator is developing the fan-made, non-commercial AddOn for the game World of Warcraft, which is titled “Spoken” (“Project”). Talent is volunteering voice acting services for the Project. Both parties agree that this is a non-monetary, passion-driven collaboration: no financial compensation, fees, or royalties are owed to Talent now or in the future, and the Project is not intended for commercial profit.",
    ],
    de: [
      "Der Creator entwickelt das nicht-kommerzielle AddOn für das Spiel World of Warcraft mit dem Titel „Spoken“ („Projekt“). Das Talent stellt seine/ihre Synchronsprecher-Leistungen ehrenamtlich für das Projekt zur Verfügung. Beide Parteien sind sich einig, dass es sich um eine unentgeltliche Zusammenarbeit aus Leidenschaft handelt: Dem Talent stehen weder jetzt noch in Zukunft finanzielle Vergütungen, Honorare oder Tantiemen zu, und das Projekt ist nicht auf kommerziellen Gewinn ausgerichtet.",
    ],
  },
  {
    title: { en: "2. Grant of Rights & Credit", de: "2. Rechteeinräumung & Namensnennung" },
    en: [
      "By accepting this Agreement, Talent grants Creator a non-exclusive, worldwide, royalty-free license to record, edit, synchronize, and distribute Talent's voice, acting, singing, and recordings thereof (“Performances”) as part of the Project, as well as in trailers, teasers, and promotional materials for the Project. The license for each Performance is granted when Talent uploads it to the Project while this Agreement is in force.",
      "Creator agrees to credit Talent in the Project under the Credit Name listed above, unless Talent asks to remain uncredited.",
    ],
    de: [
      "Mit der Annahme dieser Vereinbarung räumt das Talent dem Creator ein nicht-exklusives, weltweites, gebührenfreies Nutzungsrecht ein, die Stimme, das Schauspiel, den Gesang und die entsprechenden Aufnahmen des Talents („Darbietungen“) aufzunehmen, zu bearbeiten, zu synchronisieren und als Teil des Projekts sowie in Trailern, Teasern und Werbematerialien für das Projekt zu verbreiten. Das Nutzungsrecht an einer Darbietung wird jeweils eingeräumt, wenn das Talent sie während der Geltung dieser Vereinbarung in das Projekt hochlädt.",
      "Der Creator verpflichtet sich, das Talent unter dem oben genannten Credit-Namen im Projekt zu nennen, sofern das Talent nicht ausdrücklich ungenannt bleiben möchte.",
    ],
  },
  {
    title: { en: "3. AI Protection", de: "3. KI-Schutz (Künstliche Intelligenz)" },
    en: [
      "For the avoidance of doubt, the rights granted above strictly exclude any artificial intelligence or synthetic media uses. No AI training, voice cloning, synthetic voice generation, or creation of a digital replica of Talent's voice is permitted under this Agreement. Creator agrees not to use, sell, or upload Talent's Performances or recordings to train, develop, or operate any artificial intelligence, machine learning, voice synthesis, or voice cloning system. Any such use requires a separate written agreement with Talent.",
    ],
    de: [
      "Zur Klarstellung wird festgehalten, dass die oben eingeräumten Rechte jegliche Nutzung im Zusammenhang mit künstlicher Intelligenz oder synthetischen Medien ausdrücklich ausschließen. Im Rahmen dieser Vereinbarung sind keinerlei KI-Training, Stimmklone (Voice Cloning), synthetische Stimmgenerierung oder die Erstellung einer digitalen Nachbildung der Stimme des Talents gestattet. Der Creator verpflichtet sich, die Darbietungen oder Aufnahmen des Talents nicht zu verwenden, zu verkaufen oder hochzuladen, um Systeme für künstliche Intelligenz, maschinelles Lernen, Sprachsynthese oder Stimmklonen zu trainieren, zu entwickeln oder zu betreiben. Jede derartige Nutzung bedarf einer gesonderten schriftlichen Vereinbarung mit dem Talent.",
    ],
  },
  {
    title: { en: "4. Dropping Out & Replacement", de: "4. Ausstieg & Neubesetzung" },
    en: [
      "Because this is a flexible, non-commercial project, either party may end Talent's involvement at any time with written notice (including via the email addresses listed above, or the Withdraw button on the Project's agreement page).",
      "If Talent leaves before release: Creator will recast the role and will not use Talent's Performances in the Project.",
      "If Talent leaves after release: Upon written request, Creator will remove and replace Talent's Performances in the next scheduled update (or within 30 days) and remove Talent's name from the credits if requested. Talent understands that Creator cannot recall or delete copies of the program that were already downloaded or distributed prior to that update.",
    ],
    de: [
      "Da es sich um ein flexibles, nicht-kommerzielles Projekt handelt, kann jede Partei die Mitwirkung des Talents jederzeit durch schriftliche Mitteilung (einschließlich per E-Mail an die oben genannten Adressen oder über die Schaltfläche „Zurückziehen“ auf der Vereinbarungsseite des Projekts) beenden.",
      "Ausstieg vor Veröffentlichung: Der Creator besetzt die Rolle neu und verwendet die Darbietungen des Talents nicht im Projekt.",
      "Ausstieg nach Veröffentlichung: Auf schriftliche Aufforderung hin wird der Creator die Darbietungen des Talents im nächsten geplanten Update (oder innerhalb von 30 Tagen) entfernen und ersetzen sowie auf Wunsch den Namen des Talents aus den Credits streichen. Das Talent erkennt an, dass der Creator Kopien des Programms, die bereits vor diesem Update heruntergeladen oder verbreitet wurden, nicht zurückrufen oder löschen kann.",
    ],
  },
  {
    title: { en: "5. Warranties & Language", de: "5. Zusicherungen & Vertragssprache" },
    en: [
      "Talent confirms that they are at least 18 years old, that their Performances are original, they have the full right to enter into this Agreement, and their participation does not violate any third-party agreements. In the event of any discrepancy between the English and German versions, the English text shall prevail.",
    ],
    de: [
      "Das Talent bestätigt, dass er/sie mindestens 18 Jahre alt ist, seine/ihre Darbietungen eigenständig erbracht wurden, er/sie uneingeschränkt berechtigt ist, diese Vereinbarung abzuschließen, und seine/ihre Mitwirkung keine Vereinbarungen mit Dritten verletzt. Bei Abweichungen zwischen der englischen und der deutschen Fassung ist der englische Text maßgeblich.",
    ],
  },
  {
    title: { en: "6. Electronic Acceptance", de: "6. Elektronische Annahme" },
    en: [
      "Creator offers this Agreement by publishing it on the Project's site. Talent accepts it by confirming it there while signed in to their account. Both parties agree that this electronic acceptance binds them as a signature would. Each party receives a copy by email.",
    ],
    de: [
      "Der Creator bietet diese Vereinbarung durch ihre Veröffentlichung auf der Website des Projekts an. Das Talent nimmt sie an, indem es sie dort angemeldet in seinem Konto bestätigt. Beide Parteien sind sich einig, dass diese elektronische Annahme sie wie eine Unterschrift bindet. Jede Partei erhält eine Kopie per E-Mail.",
    ],
  },
];

const BLANK = "________________";

/**
 * The whole agreement as plain text, both languages, with the parties filled in.
 *
 * Without a talent it is the offer: what the page shows and what the acceptance's hash is of,
 * so the hash does not depend on what the voice actor typed. With one it is the copy mailed.
 */
export function agreementText(creator: Creator, talent?: Talent): string {
  const t = talent ?? { legalName: BLANK, creditName: BLANK, email: BLANK };
  const parties = [
    "Parties / Vertragsparteien",
    "",
    `Creator: ${creator.name}, known online as / online bekannt als ${creator.handle}, reachable at / erreichbar unter ${creator.email}`,
    `Talent: ${t.legalName}, to be credited as / in den Credits zu nennen als ${t.creditName}, reachable at / erreichbar unter ${t.email}`,
  ];
  const body = SECTIONS.flatMap((section) => [
    "",
    section.title.en,
    ...section.en,
    "",
    section.title.de,
    ...section.de,
  ]);
  return [
    `${AGREEMENT_TITLE.en} / ${AGREEMENT_TITLE.de}`,
    `Version ${AGREEMENT_VERSION}`,
    "",
    ...parties,
    ...body,
  ].join("\n");
}

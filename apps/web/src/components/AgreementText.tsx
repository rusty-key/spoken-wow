import {
  AGREEMENT_VERSION,
  ENGLISH,
  translationFor,
  type Creator,
  type Document,
  type Talent,
} from "@/lib/agreement/text";
import type { Lang } from "@/lib/lang";

const BLANK = "________________";

/**
 * The agreement in English, with the page language's translation beside it when one is checked,
 * section by section, so an actor can hold each clause against the binding text.
 */
export default function AgreementText({ creator, lang, talent }: { creator: Creator; lang: Lang; talent?: Talent | null }) {
  const translation = translationFor(lang);
  const docs: { doc: Document; lang: string }[] = [
    { doc: ENGLISH, lang: "en" },
    ...(translation ? [{ doc: translation, lang: translation.lang.slice(0, 2) }] : []),
  ];
  const filled = talent ?? { legalName: BLANK, creditName: BLANK, email: BLANK };
  const columns = translation ? "md:grid-cols-2" : "";

  return (
    <article className="max-w-5xl text-sm leading-relaxed">
      <header className="mb-4">
        {docs.map(({ doc, lang: code }, index) => (
          <h2 key={code} lang={code} className={index === 0 ? "text-lg font-semibold" : "text-muted-foreground font-semibold"}>
            {doc.title}
          </h2>
        ))}
        <p className="text-muted-foreground text-xs">Version {AGREEMENT_VERSION}</p>
        {translation && (
          <p lang={docs[1].lang} className="text-muted-foreground mt-1 text-xs">
            {translation.note}
          </p>
        )}
      </header>
      <div className="divide-y rounded-md border">
        <section className={`grid gap-4 p-3 ${columns}`}>
          {docs.map(({ doc, lang: code }) => (
            <div key={code} lang={code}>
              <h3 className="mb-1 font-semibold">{doc.parties}</h3>
              <p>{doc.creatorLine(creator)}</p>
              <p>{doc.talentLine(filled)}</p>
            </div>
          ))}
        </section>
        {ENGLISH.sections.map((section, index) => (
          <section key={section.title} className={`grid gap-4 p-3 ${columns}`}>
            {docs.map(({ doc, lang: code }) => (
              <div key={code} lang={code}>
                <h3 className="mb-1 font-semibold">{doc.sections[index].title}</h3>
                {doc.sections[index].body.map((paragraph) => (
                  <p key={paragraph} className="mb-2">
                    {paragraph}
                  </p>
                ))}
              </div>
            ))}
          </section>
        ))}
      </div>
    </article>
  );
}

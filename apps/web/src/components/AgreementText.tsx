import { AGREEMENT_VERSION, filledDocs, translationFor, type Creator, type Talent } from "@/lib/agreement/text";
import { BASE_LANG, langTag, type Lang } from "@/lib/lang";

/**
 * The agreement in English, with the page language's translation beside it when one is checked,
 * section by section, so an actor can hold each clause against the binding text. Drawn from the
 * same filled documents that are hashed and kept, so the page cannot show other words.
 */
export default function AgreementText({ creator, lang, talent }: { creator: Creator; lang: Lang; talent?: Talent | null }) {
  const docs = filledDocs(creator, lang, talent ?? undefined);
  const tags = [langTag(BASE_LANG), ...(docs.length > 1 ? [langTag(translationFor(lang)!.lang)] : [])];
  const [english, ...translations] = docs;
  const columns = translations.length > 0 ? "md:grid-cols-2" : "";

  return (
    <article className="max-w-5xl text-sm leading-relaxed">
      <header className="mb-4">
        <h2 lang={tags[0]} className="text-lg font-semibold">
          {english.title}
        </h2>
        {translations.map((doc, index) => (
          <h2 key={doc.title} lang={tags[index + 1]} className="text-muted-foreground font-semibold">
            {doc.title}
          </h2>
        ))}
        <p className="text-muted-foreground text-xs">Version {AGREEMENT_VERSION}</p>
        {translations.map((doc, index) => (
          <p key={doc.title} lang={tags[index + 1]} className="text-muted-foreground mt-1 text-xs">
            {doc.note}
          </p>
        ))}
      </header>
      <div className="divide-y rounded-md border">
        <section className={`grid gap-4 p-3 ${columns}`}>
          {docs.map((doc, index) => (
            <div key={doc.title} lang={tags[index]}>
              <h3 className="mb-1 font-semibold">{doc.parties}</h3>
              <p>{doc.creator}</p>
              <p>{doc.talent}</p>
            </div>
          ))}
        </section>
        {english.sections.map((section, row) => (
          <section key={section.title} className={`grid gap-4 p-3 ${columns}`}>
            {docs.map((doc, index) => (
              <div key={doc.title} lang={tags[index]}>
                <h3 className="mb-1 font-semibold">{doc.sections[row].title}</h3>
                {doc.sections[row].body.map((paragraph) => (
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

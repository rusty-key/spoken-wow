import { AGREEMENT_TITLE, AGREEMENT_VERSION, SECTIONS, type Creator, type Talent } from "@/lib/agreement/text";

/** The agreement, English beside German, as in the PDF the voice actors first saw. */
export default function AgreementText({ creator, talent }: { creator: Creator; talent?: Talent | null }) {
  const blank = <span className="text-muted-foreground">________________</span>;
  return (
    <article className="max-w-5xl text-sm leading-relaxed">
      <header className="mb-4">
        <h2 className="text-lg font-semibold">{AGREEMENT_TITLE.en}</h2>
        <p className="text-muted-foreground font-semibold">{AGREEMENT_TITLE.de}</p>
        <p className="text-muted-foreground text-xs">Version {AGREEMENT_VERSION}</p>
      </header>
      <section className="mb-4 rounded-md border p-3">
        <h3 className="font-semibold">Parties / Vertragsparteien</h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Creator</dt>
          <dd>
            {creator.name}, known online as / online bekannt als {creator.handle}, {creator.email}
          </dd>
          <dt className="text-muted-foreground">Talent</dt>
          <dd>
            {talent ? talent.legalName : blank}, credited as / genannt als {talent ? talent.creditName : blank},{" "}
            {talent ? talent.email : blank}
          </dd>
        </dl>
      </section>
      <div className="divide-y rounded-md border">
        {SECTIONS.map((section) => (
          <section key={section.title.en} className="grid gap-4 p-3 md:grid-cols-2">
            <div lang="en">
              <h3 className="mb-1 font-semibold">{section.title.en}</h3>
              {section.en.map((paragraph) => (
                <p key={paragraph} className="mb-2">
                  {paragraph}
                </p>
              ))}
            </div>
            <div lang="de">
              <h3 className="mb-1 font-semibold">{section.title.de}</h3>
              {section.de.map((paragraph) => (
                <p key={paragraph} className="mb-2">
                  {paragraph}
                </p>
              ))}
            </div>
          </section>
        ))}
      </div>
    </article>
  );
}

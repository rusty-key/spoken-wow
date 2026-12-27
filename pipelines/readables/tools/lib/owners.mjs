// Which items and objects tell a page apart. Shared by the export and the site's matcher.

/**
 * The Plain Letter a letter becomes when it is taken out of the mailbox. Every copy is this one
 * item with its own words, so neither the item nor its name tells one letter from another.
 */
export const LETTER_COPY_ITEM = 8383;

/**
 * What each language's client calls the letter copy, as players' clients sent it.
 *
 * @type {Record<string, string>}
 */
const LETTER_COPY_TITLES = {
  enUS: "Plain Letter",
  deDE: "Schlichter Brief",
  esES: "Carta lisa",
  esMX: "Carta lisa",
  frFR: "Lettre simple",
  koKR: "일반 편지",
  ptBR: "Carta Simples",
  ruRU: "Обычное письмо",
  zhCN: "普通信件",
  zhTW: "普通信件",
};

/**
 * Whether a title is the letter copy's in any language. A page with no text in the language being
 * read is titled in another one.
 *
 * @param {string} title
 * @returns {boolean}
 */
export function isLetterCopyTitle(title) {
  return Object.values(LETTER_COPY_TITLES).includes(title.trim());
}

/**
 * Whether an owner names one book, as every owner but the letter copy does.
 *
 * @param {"object" | "item"} kind
 * @param {number} id
 * @returns {boolean}
 */
export function namesOneBook(kind, id) {
  return !(kind === "item" && id === LETTER_COPY_ITEM);
}

/**
 * Whether a page a client sent was read off the letter copy. Known by the title where the client
 * sent no item or object: addons before Spoken 3.8.4 named none, and their letters would
 * otherwise match whichever letter was accepted first.
 *
 * @param {string} lang
 * @param {string} title
 * @param {{ item?: string, object?: string }} openedBy
 * @returns {boolean}
 */
export function isLetterCopy(lang, title, { item, object }) {
  if (item || object) return Number(item) === LETTER_COPY_ITEM;
  return title.trim() === LETTER_COPY_TITLES[lang];
}

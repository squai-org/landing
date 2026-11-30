const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export const decodeEntities = (value: string): string =>
  value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (entity, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    if (code.startsWith('#')) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    return ENTITIES[code] ?? entity;
  });

export interface FoundElement {
  attributes: Record<string, string>;
  content: string;
}

const elementPattern = (localName: string) =>
  new RegExp(`<(?:[\\w.-]+:)?${localName}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${localName}>)`, 'gi');

const attributesOf = (source: string): Record<string, string> =>
  Object.fromEntries(
    Array.from(source.matchAll(/([\w.:-]+)="([^"]*)"/g), (match) => [match[1] ?? '', decodeEntities(match[2] ?? '')]),
  );

export const findElements = (xml: string, localName: string): FoundElement[] =>
  Array.from(xml.matchAll(elementPattern(localName)), (match) => ({
    attributes: attributesOf(match[1] ?? ''),
    content: match[2] ?? '',
  }));

export const elementsByLocalName = (xml: string, localName: string): string[] =>
  findElements(xml, localName).map((found) => found.content);

export const textOf = (xml: string, localName: string): string =>
  decodeEntities(elementsByLocalName(xml, localName)[0] ?? '').trim();

export const attributeOf = (xml: string, localName: string, attribute: string): string =>
  findElements(xml, localName)[0]?.attributes[attribute] ?? '';

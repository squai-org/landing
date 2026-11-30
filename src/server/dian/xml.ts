export type Namespaces = Readonly<Record<string, string>>;

export interface XmlElement {
  name: string;
  namespaces: Namespaces;
  attributes: Readonly<Record<string, string>>;
  children: XmlNode[];
}

export type XmlNode = XmlElement | string;

type Child = XmlNode | null | undefined | false;

export const element = (
  name: string,
  attributes: Record<string, string> = {},
  ...children: Child[]
): XmlElement => ({
  name,
  namespaces: {},
  attributes,
  children: children.filter((child): child is XmlNode => child !== null && child !== undefined && child !== false),
});

export const withNamespaces = (node: XmlElement, namespaces: Namespaces): XmlElement => ({ ...node, namespaces });

const escapeText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');

const escapeAttribute = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');

const prefixOf = (qualifiedName: string): string => {
  const colon = qualifiedName.indexOf(':');
  return colon < 0 ? '' : qualifiedName.slice(0, colon);
};

const localNameOf = (qualifiedName: string): string => qualifiedName.slice(qualifiedName.indexOf(':') + 1);

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const attributeSortKey = (name: string, inScope: Namespaces): [string, string] => {
  const prefix = prefixOf(name);
  if (!prefix) return ['', name];
  const uri = inScope[prefix];
  if (uri === undefined) throw new Error(`Prefijo sin declarar: ${prefix}`);
  return [uri, localNameOf(name)];
};

const serialize = (node: XmlElement, inherited: Namespaces, rendered: Namespaces): string => {
  const inScope = { ...inherited, ...node.namespaces };
  const declarations = Object.keys(inScope)
    .filter((prefix) => rendered[prefix] !== inScope[prefix])
    .sort(compareText)
    .map((prefix) => `${prefix ? `xmlns:${prefix}` : 'xmlns'}="${escapeAttribute(inScope[prefix] ?? '')}"`);
  const attributes = Object.keys(node.attributes)
    .map((name) => ({ name, key: attributeSortKey(name, inScope) }))
    .sort((a, b) => compareText(a.key[0], b.key[0]) || compareText(a.key[1], b.key[1]))
    .map(({ name }) => `${name}="${escapeAttribute(node.attributes[name] ?? '')}"`);
  const head = [node.name, ...declarations, ...attributes].join(' ');
  const body = node.children
    .map((child) => (typeof child === 'string' ? escapeText(child) : serialize(child, inScope, inScope)))
    .join('');
  return `<${head}>${body}</${node.name}>`;
};

export const canonicalize = (node: XmlElement, ancestorNamespaces: Namespaces = {}): string =>
  serialize(node, ancestorNamespaces, {});

export const xmlDocument = (root: XmlElement): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="no"?>${canonicalize(root)}`;

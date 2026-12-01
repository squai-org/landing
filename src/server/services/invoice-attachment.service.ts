import { buildInvoiceAttachment, createDianClient, parseDianConfig, toBase64 } from '../dian';
import type { BrevoAttachment } from '../lib/brevo';
import { findDocument } from '../repositories/electronic-document.repository';
import type { Env } from '../types';

const decodeBase64Utf8 = (base64: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));

export interface InvoiceEmailAttachment {
  number: string;
  attachment: BrevoAttachment;
}

export const invoiceAttachment = async (
  env: Env,
  orderId: string,
  options: { timeoutMs?: number } = {},
): Promise<InvoiceEmailAttachment> => {
  const document = await findDocument(env.DB, orderId, 'invoice');
  if (!document?.cufe || document.status !== 'accepted') throw new Error(`La factura de ${orderId} no esta aceptada`);
  if (!env.DIAN_CONFIG || !env.DIAN_CERTIFICATE) throw new Error('Faltan DIAN_CONFIG o DIAN_CERTIFICATE');

  const config = parseDianConfig(env.DIAN_CONFIG);
  const dian = createDianClient({ url: config.url, certificate: env.DIAN_CERTIFICATE, timeoutMs: options.timeoutMs });
  const [invoiceXml, status] = await Promise.all([dian.getXmlByDocumentKey(document.cufe), dian.getStatus(document.cufe)]);
  if (status.state !== 'accepted' || !status.applicationResponse) {
    throw new Error(`La DIAN no entrego la respuesta de validacion de ${orderId}`);
  }

  const built = await buildInvoiceAttachment({
    invoiceXml,
    applicationResponseXml: decodeBase64Utf8(status.applicationResponse),
    certificate: env.DIAN_CERTIFICATE,
  });
  return { number: built.number, attachment: { name: built.fileName, content: toBase64(built.zip) } };
};

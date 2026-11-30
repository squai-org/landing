import type { SigningCertificate } from './certificate.ts';
import { sha256Base64, signRsaSha256Base64 } from './crypto.ts';
import { canonicalize, element, type XmlElement } from './xml.ts';

export const SIGNATURE_POLICY = {
  identifier: 'https://facturaelectronica.dian.gov.co/politicadefirma/v2/politicadefirmav2.pdf',
  description: 'Política de firma para facturas electrónicas de la República de Colombia.',
  sha256: 'dMoMvtcG5aIzgYo0tIsSQeVJBDnUnfSOfBpxXrmor0Y=',
};

const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const SIGNED_PROPERTIES_TYPE = 'http://uri.etsi.org/01903#SignedProperties';

const digestMethod = () => element('ds:DigestMethod', { Algorithm: SHA256 });

const reference = (attributes: Record<string, string>, digest: string, ...transforms: XmlElement[]) =>
  element(
    'ds:Reference',
    attributes,
    transforms.length > 0 && element('ds:Transforms', {}, ...transforms),
    digestMethod(),
    element('ds:DigestValue', {}, digest),
  );

export type SignedDocumentBuilder = (signature: XmlElement | null) => XmlElement;

export interface EnvelopedSignatureOptions {
  id: string;
  signingTime: string;
}

export const signEnveloped = async (
  build: SignedDocumentBuilder,
  certificate: SigningCertificate,
  { id, signingTime }: EnvelopedSignatureOptions,
): Promise<XmlElement> => {
  const unsigned = build(null);
  const scope = unsigned.namespaces;

  const keyInfo = element(
    'ds:KeyInfo',
    { Id: `${id}-keyinfo` },
    element(
      'ds:X509Data',
      {},
      ...certificate.chain.map((link) => element('ds:X509Certificate', {}, link.certificateBase64)),
    ),
  );

  const signedProperties = element(
    'xades:SignedProperties',
    { Id: `${id}-signedprops` },
    element(
      'xades:SignedSignatureProperties',
      {},
      element('xades:SigningTime', {}, signingTime),
      element(
        'xades:SigningCertificate',
        {},
        ...certificate.chain.map((link) =>
          element(
            'xades:Cert',
            {},
            element('xades:CertDigest', {}, digestMethod(), element('ds:DigestValue', {}, link.certificateSha256)),
            element(
              'xades:IssuerSerial',
              {},
              element('ds:X509IssuerName', {}, link.issuerName),
              element('ds:X509SerialNumber', {}, link.serialNumber),
            ),
          ),
        ),
      ),
      element(
        'xades:SignaturePolicyIdentifier',
        {},
        element(
          'xades:SignaturePolicyId',
          {},
          element(
            'xades:SigPolicyId',
            {},
            element('xades:Identifier', {}, SIGNATURE_POLICY.identifier),
            element('xades:Description', {}, SIGNATURE_POLICY.description),
          ),
          element('xades:SigPolicyHash', {}, digestMethod(), element('ds:DigestValue', {}, SIGNATURE_POLICY.sha256)),
        ),
      ),
      element(
        'xades:SignerRole',
        {},
        element('xades:ClaimedRoles', {}, element('xades:ClaimedRole', {}, 'supplier')),
      ),
    ),
  );

  const [documentDigest, keyInfoDigest, signedPropertiesDigest] = await Promise.all([
    sha256Base64(canonicalize(unsigned)),
    sha256Base64(canonicalize(keyInfo, scope)),
    sha256Base64(canonicalize(signedProperties, scope)),
  ]);

  const signedInfo = element(
    'ds:SignedInfo',
    {},
    element('ds:CanonicalizationMethod', { Algorithm: C14N }),
    element('ds:SignatureMethod', { Algorithm: RSA_SHA256 }),
    reference({ Id: `${id}-ref0`, URI: '' }, documentDigest, element('ds:Transform', { Algorithm: ENVELOPED })),
    reference({ URI: `#${id}-keyinfo` }, keyInfoDigest),
    reference({ Type: SIGNED_PROPERTIES_TYPE, URI: `#${id}-signedprops` }, signedPropertiesDigest),
  );

  const signatureValue = await signRsaSha256Base64(certificate.privateKey, canonicalize(signedInfo, scope));

  return build(
    element(
      'ds:Signature',
      { Id: id },
      signedInfo,
      element('ds:SignatureValue', { Id: `${id}-sigvalue` }, signatureValue),
      keyInfo,
      element(
        'ds:Object',
        {},
        element('xades:QualifyingProperties', { Target: `#${id}` }, signedProperties),
      ),
    ),
  );
};

import fs from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';
import { randomBytes, X509Certificate } from 'node:crypto';

export function makeCertificates(dir, initial) {
  const certificateFile = path.join(dir, 'server.pem');
  const keyFile = path.join(dir, 'server-key.pem');
  const caFile = path.join(dir, 'ca.pem');
  const caKeyFile = path.join(dir, 'ca-key.pem');
  const keypair = () => forge.pki.rsa.generateKeyPair({ bits: 2048 });
  const newCertificate = (keys, commonName) => {
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01' + randomBytes(15).toString('hex');
    cert.validity.notBefore = new Date(Date.now() - 60000);
    cert.validity.notAfter = new Date(Date.now() + 30 * 86400000);
    cert.setSubject([{ name: 'commonName', value: commonName }]);
    return cert;
  };
  if (initial) {
    const keys = keypair();
    const ca = newCertificate(keys, 'HomeCare Lab CA');
    ca.setIssuer(ca.subject.attributes);
    ca.setExtensions([{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true }]);
    ca.sign(keys.privateKey, forge.md.sha256.create());
    fs.writeFileSync(caFile, forge.pki.certificateToPem(ca), { flag: 'wx' });
    fs.writeFileSync(caKeyFile, forge.pki.privateKeyToPem(keys.privateKey), { flag: 'wx' });
  }
  const ca = forge.pki.certificateFromPem(fs.readFileSync(caFile, 'utf8'));
  const caKey = forge.pki.privateKeyFromPem(fs.readFileSync(caKeyFile, 'utf8'));
  const keys = keypair();
  const cert = newCertificate(keys, 'localhost');
  cert.setIssuer(ca.subject.attributes);
  cert.setExtensions([{ name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }]);
  cert.sign(caKey, forge.md.sha256.create());
  if (!initial) {
    const suffix = Date.now().toString();
    fs.renameSync(certificateFile, certificateFile + '.' + suffix);
    fs.renameSync(keyFile, keyFile + '.' + suffix);
  }
  fs.writeFileSync(certificateFile, forge.pki.certificateToPem(cert), { flag: 'wx' });
  fs.writeFileSync(keyFile, forge.pki.privateKeyToPem(keys.privateKey), { flag: 'wx' });
}

export function certificateInfo(dir) {
  const cert = new X509Certificate(fs.readFileSync(path.join(dir, 'server.pem')));
  return { subject: cert.subject, fingerprint256: cert.fingerprint256, validTo: cert.validTo, subjectAltName: cert.subjectAltName };
}

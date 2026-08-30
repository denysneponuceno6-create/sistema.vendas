import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';

@Injectable()
export class CryptoService {
  private readonly kek: Buffer;

  constructor() {
    const key = process.env.ENCRYPTION_KEK;
    if (!key || key.length < 32) {
      throw new Error('ENCRYPTION_KEK deve ter no mínimo 32 caracteres');
    }
    this.kek = createHash('sha256').update(key).digest();
  }

  encrypt(plaintext: string, aad: string): { ciphertext: Buffer; keyId: string } {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.kek, iv);
    cipher.setAAD(Buffer.from(aad));
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const payload = Buffer.concat([iv, authTag, encrypted]);
    return { ciphertext: payload, keyId: 'v1' };
  }

  decrypt(payload: Buffer, aad: string): string {
    const iv = payload.subarray(0, 12);
    const authTag = payload.subarray(12, 28);
    const encrypted = payload.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.kek, iv);
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  }
}

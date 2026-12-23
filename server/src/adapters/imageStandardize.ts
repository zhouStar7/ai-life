import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { Profile } from '@prisma/client';
import { modelEndpoint } from '../../../shared/modelEndpoint.js';
import { mediaImage } from '../mediaStorage.js';
import { isPrivateIp } from './recipeImport.js';

// Pin a public IPv4 address for this TLS connection. Never follow redirects or output URLs.
async function edit(url: URL, key: string, form: FormData) {
  if (url.protocol !== 'https:' || url.hostname.includes(':')) throw Error();
  const signal = AbortSignal.timeout(30_000);
  const { address } = await lookup(url.hostname, { family: 4 });
  if (isPrivateIp(address) || /^(198\.(18|19)\.|192\.0\.0\.)/.test(address)) throw Error();
  const payload = new Response(form);
  const bytes = Buffer.from(await payload.arrayBuffer());
  return new Promise<unknown>((resolve, reject) => {
    const req = request(url, {
      method: 'POST', agent: false, signal, family: 4,
      lookup: (_, _options, done) => done(null, address, 4),
      headers: {
        'Content-Type': payload.headers.get('content-type')!, 'Content-Length': bytes.length,
        ...(key ? { Authorization: 'Bearer ' + key } : {}),
      },
    }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('error', reject);
      if (res.statusCode !== 200) { res.destroy(); reject(Error()); return; }
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 12_000_000) res.destroy(Error());
        else chunks.push(chunk);
      });
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch { reject(Error()); }
      });
    });
    req.on('error', reject);
    req.end(bytes);
  });
}

export async function standardize(profile: Profile, image: string, send = edit) {
  const base = profile.imageModelUseSameEndpoint ? profile.modelBase : profile.imageModelBase;
  const key = profile.imageModelUseSameEndpoint ? profile.modelKey : profile.imageModelKey;
  if (!base || !profile.imageModelName) return { status: 'unconfigured' };
  try {
    const input = mediaImage(image, true);
    if (!input) throw Error();
    const form = new FormData();
    form.set('model', profile.imageModelName);
    form.set('image', new Blob([input.bytes], { type: image.slice(5, image.indexOf(';')) }), 'item.' + input.ext);
    form.set('prompt', 'Isolate only the entire garment or accessory. Center it with even margins on transparent background. Preserve exact colors, texture, patterns, silhouette and proportions. No person, props, shadows or text.');
    form.set('background', 'transparent');
    form.set('output_format', 'png');
    const result = await send(new URL(modelEndpoint(base).apiBase + '/images/edits'), key, form) as { data?: { b64_json?: string }[] };
    const encoded = result.data?.[0]?.b64_json;
    if (typeof encoded !== 'string' || encoded.length > 11_500_000) throw Error();
    const cover = 'data:image/png;base64,' + encoded;
    const png = mediaImage(cover, true)?.bytes;
    if (!png || png.length < 45 || png.toString('ascii', 12, 16) !== 'IHDR'
      || png.readUInt32BE(16) > 4096 || png.readUInt32BE(20) > 4096 || ![4, 6].includes(png[25])
      || png.toString('ascii', png.length - 8, png.length - 4) !== 'IEND') throw Error();
    return { status: 'ready', cover };
  } catch {
    return { status: 'failed' };
  }
}

import { compatibleRequest, ModelError, probeImage, readModelJson, type ModelConfig } from './model.js';

// Only send fixed synthetic content. Never fetch or forward a generated URL.
export async function checkImageModel(config: ModelConfig, edit: boolean) {
  let body: string | FormData;
  if (edit) {
    body = new FormData();
    body.set('model', config.model);
    body.set('prompt', 'Change the solid square to blue.');
    const png = Buffer.from(probeImage.split(',')[1], 'base64');
    body.set('image', new Blob([png], { type: 'image/png' }), 'square.png');
  } else {
    body = JSON.stringify({ model: config.model, prompt: 'A solid blue square.', n: 1 });
  }
  const path = edit ? '/images/edits' : '/images/generations';
  const response = await compatibleRequest(config, path, AbortSignal.timeout(90_000), body);
  const result = await readModelJson(response);
  const image = Array.isArray(result?.data) && result.data[0];
  const hasUrl = typeof image?.url === 'string' && /^https?:\/\//i.test(image.url);
  const hasData = typeof image?.b64_json === 'string' && image.b64_json.trim().length > 0;
  if (!hasUrl && !hasData) throw new ModelError('invalid_response', response.status);
}

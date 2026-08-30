const DEFAULT_MODEL = 'openai/gpt-image-1';
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type OpenRouterImageResponse = {
  data?: Array<{
    b64_json?: string;
    media_type?: string;
  }>;
  model?: string;
  usage?: {
    cost?: number;
  };
  error?: {
    message?: string;
  };
};

function safeProviderError(payload: OpenRouterImageResponse, status: number) {
  if (status === 401 || status === 403) {
    return 'OpenRouter afviste API-nøglen. Kontrollér OPENROUTER_API_KEY.';
  }
  if (status === 402) {
    return 'OpenRouter-kontoen mangler credits til billedbehandling.';
  }
  if (status === 429) {
    return 'OpenRouter har for mange forespørgsler lige nu. Prøv igen om et øjeblik.';
  }
  return payload.error?.message?.slice(0, 240) || 'AI-modellen kunne ikke behandle billedet.';
}

export async function POST(request: Request) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'AI-funktionen kræver OPENROUTER_API_KEY. Brug lokal skarphed indtil nøglen er sat.' },
      { status: 503 },
    );
  }

  try {
    const form = await request.formData();
    const image = form.get('image');
    const scale = Number(form.get('scale'));
    const strength = Number(form.get('strength'));

    if (!(image instanceof File)) {
      return Response.json({ error: 'Der mangler et billede.' }, { status: 400 });
    }
    if (!ACCEPTED_TYPES.has(image.type)) {
      return Response.json({ error: 'Kun JPG, PNG og WebP understøttes.' }, { status: 415 });
    }
    if (image.size > MAX_FILE_SIZE) {
      return Response.json({ error: 'Billedet må højst fylde 10 MB.' }, { status: 413 });
    }
    if (![2, 4, 8, 16, 32].includes(scale) || !Number.isFinite(strength)) {
      return Response.json({ error: 'Ugyldige upscale-indstillinger.' }, { status: 400 });
    }

    const sourceBase64 = Buffer.from(await image.arrayBuffer()).toString('base64');
    const sourceDataUrl = `data:${image.type};base64,${sourceBase64}`;
    const model = process.env.OPENROUTER_IMAGE_MODEL || DEFAULT_MODEL;
    const preservation = strength <= 45 ? 'extremely conservative' : strength >= 80 ? 'strong but faithful' : 'careful and faithful';

    const providerResponse = await fetch('https://openrouter.ai/api/v1/images', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.SITE_URL || 'http://localhost:3000',
        'X-Title': 'Pixelværk Image Upscaler',
      },
      body: JSON.stringify({
        model,
        prompt: [
          `Upscale this exact source image with ${preservation} detail reconstruction.`,
          `Target approximately ${scale}x the source resolution.`,
          'Preserve the original composition, crop, aspect ratio, camera perspective, color palette, lighting, faces, identity, anatomy, objects, logos, written text, and all spatial relationships exactly.',
          'Remove compression artifacts, aliasing, blur, and noise only when it can be done without inventing content.',
          'Reconstruct plausible micro-texture in existing surfaces, but do not add, remove, restyle, reposition, or reinterpret anything.',
          'The output must look like the same photograph or artwork captured at a higher native resolution, not a new variation.',
        ].join(' '),
        input_references: [
          {
            type: 'image_url',
            image_url: { url: sourceDataUrl },
          },
        ],
        n: 1,
        quality: 'high',
        output_format: 'png',
      }),
    });

    let payload: OpenRouterImageResponse;
    try {
      payload = (await providerResponse.json()) as OpenRouterImageResponse;
    } catch {
      payload = {};
    }

    if (!providerResponse.ok) {
      return Response.json(
        { error: safeProviderError(payload, providerResponse.status) },
        { status: providerResponse.status >= 500 ? 502 : providerResponse.status },
      );
    }

    const output = payload.data?.[0];
    if (!output?.b64_json) {
      return Response.json({ error: 'AI-modellen returnerede ikke et færdigt billede.' }, { status: 502 });
    }

    return Response.json(
      {
        image: `data:${output.media_type || 'image/png'};base64,${output.b64_json}`,
        model: payload.model || model,
        cost: payload.usage?.cost,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  } catch (error) {
    console.error('Pixelværk upscale error', error);
    return Response.json(
      { error: 'Billedet kunne ikke behandles lige nu. Prøv igen eller brug lokal skarphed.' },
      { status: 500 },
    );
  }
}

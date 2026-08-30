const DEFAULT_MODEL = 'openai/gpt-image-1';

export async function GET() {
  return Response.json(
    {
      configured: Boolean(process.env.OPENROUTER_API_KEY),
      model: process.env.OPENROUTER_IMAGE_MODEL || DEFAULT_MODEL,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}

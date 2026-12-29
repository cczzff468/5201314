export async function GET(): Promise<Response> {
  return new Response(`pong ${Date.now()}`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const apiKey = process.env.OPEN_ROUTER_API_KEY_1;
const url = 'https://openrouter.ai/api/v1/chat/completions';

async function testVision(model) {
  console.log(`\n=== VISION TEST: ${model} via OpenRouter ===`);
  
  try {
    const testImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://freerouter.local',
        'X-Title': 'FreeRouter live smoke',
      },
      body: JSON.stringify({
        model,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'Describe this image' },
            { type: 'image', image_url: { url: testImage } }
          ]
        }],
        max_tokens: 50,
      })
    });
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    console.log(`Status: ${response.status}`);
    console.log(`Content: ${content.slice(0, 300)}`);
    const passed = content.length > 10;
    console.log(`Vision PASSED: ${passed}`);
    return { passed };
  } catch (e) {
    console.log(`Vision: FAILED - ${e.message}`);
    return { passed: false, error: e.message };
  }
}

async function main() {
  await testVision('dots-studio/dots-3-note-preview:free');
}

main().catch(console.error);
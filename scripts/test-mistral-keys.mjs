import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

// Test Mistral models with different API keys
const mistralKeys = [
  process.env.MISTRAL_API_KEY_1,
  process.env.MISTRAL_API_KEY_2,
  process.env.MISTRAL_API_KEY_3,
  process.env.MISTRAL_API_KEY_4,
  process.env.MISTRAL_API_KEY_5,
  process.env.MISTRAL_API_KEY_6,
].filter(Boolean);

const mistralUrl = 'https://api.mistral.ai/v1/chat/completions';

async function testWithKeys(model, key) {
  console.log(`\n=== ${model} with key ending in ${key.slice(-4)} ===`);
  
  // Schema test
  try {
    const response = await fetch(mistralUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Return JSON: {"status": "ok"}' }],
        max_tokens: 100,
        response_format: { type: 'json_object' },
      })
    });
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    console.log(`Schema: ${response.status} - ${content.slice(0, 100)}`);
    let passed = false;
    try { passed = JSON.parse(content).status === 'ok'; } catch {}
    console.log(`Schema PASSED: ${passed}`);
  } catch (e) {
    console.log(`Schema: FAILED - ${e.message}`);
  }
  
  // Vision test
  try {
    const testImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const response = await fetch(mistralUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'Describe this image' },
            { type: 'image_url', image_url: { url: testImage } }
          ]
        }],
        max_tokens: 50,
      })
    });
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    console.log(`Vision: ${response.status} - ${content.slice(0, 100)}`);
    console.log(`Vision PASSED: ${content.length > 10}`);
  } catch (e) {
    console.log(`Vision: FAILED - ${e.message}`);
  }
}

async function main() {
  for (const model of ['ministral-8b-2512', 'ministral-14b-2512']) {
    for (const key of mistralKeys) {
      await testWithKeys(model, key);
      // Small delay
      await new Promise(r => setTimeout(r, 1000));
    }
  }
}

main().catch(console.error);
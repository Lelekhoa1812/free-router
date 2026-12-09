import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

// Test via TokenHarbor
const tokenKey = process.env.TOKENHARBOR_API_KEY_1;
// Same base URL as src/lib/env.ts and the gateway smoke (tokenharbor-gateway-smoke.mjs).
const tokenUrl = 'https://tokenharbor.ai/v1/chat/completions';

async function testTokenModel(model) {
  console.log(`\n=== TESTING: ${model} via TokenHarbor ===`);
  
  try {
    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${tokenKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with exactly: FR_TEXT_TEST_OK' }],
        max_tokens: 50,
      })
    });
    const raw = await response.text();
    if (!response.ok) {
      console.log(`Text: FAILED (${response.status}) ${raw.slice(0, 300).replace(/\s+/g, ' ')}`);
      return;
    }
    let data;
    try { data = JSON.parse(raw); } catch { console.log(`Text: FAILED (${response.status}) non-JSON body: ${raw.slice(0, 160).replace(/\s+/g, ' ')}`); return; }
    const content = data.choices?.[0]?.message?.content || '';
    console.log(`Text: ${content.includes('FR_TEXT_TEST_OK') ? 'PASSED' : 'FAILED'} (${response.status})`);
    console.log(`  Response: ${content.slice(0, 100)}`);
  } catch (e) {
    console.log(`Text: FAILED - ${e.message}`);
  }
}

async function main() {
  if (!tokenKey) { console.log('Set TOKENHARBOR_API_KEY_1 in .env first.'); return; }
  await testTokenModel('deepseek-v4.1-flash:free');
}

main().catch(console.error);
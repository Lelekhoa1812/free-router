import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

// Test via TokenHarbor
const tokenKey = process.env.TOKENHARBOR_API_KEY_1;
const tokenUrl = 'https://api.tokenharbor.com/v1/chat/completions';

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
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    console.log(`Text: ${content.includes('FR_TEXT_TEST_OK') ? 'PASSED' : 'FAILED'} (${response.status})`);
    console.log(`  Response: ${content.slice(0, 100)}`);
  } catch (e) {
    console.log(`Text: FAILED - ${e.message}`);
  }
}

async function main() {
  await testTokenModel('deepseek-v4.1-flash:free');
}

main().catch(console.error);
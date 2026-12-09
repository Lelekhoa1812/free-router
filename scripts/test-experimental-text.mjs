import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const providers = [
  { id: 'google', prefix: 'GEMINI_API_KEY_', url: 'https://generativelanguage.googleapis.com/v1beta/models' },
  { id: 'nvidia', prefix: 'NVIDIA_NIM_API_KEY_', url: 'https://ai.api.nvidia.com/v1' },
  { id: 'openrouter', 'prefix': 'OPEN_ROUTER_API_KEY_', url: 'https://openrouter.ai/api/v1' },
];

// Experimental models with unknown text that might have recovered
const modelsToTest = [
  ['google', 'gemini-3.7-flash'],
  ['google', 'gemini-3.8-flash'],
  ['google', 'gemma-4-26b-a4b-it'],
  ['google', 'gemma-4-31b-it'],
  ['nvidia', 'z-ai/glm-5.3-flash'],
  ['nvidia', 'minimaxai/minimax-m3.1-flash'],
  ['nvidia', 'stepfun-ai/step-5-preview'],
  ['nvidia', 'meta/muse-glimmer-30b'],
  ['nvidia', 'google/diffusiongemma-26b-a4b-it'],
  ['nvidia', 'google/gemma-4-31b-it'],
  ['nvidia', 'mistralai/mistral-large-4-1t-a52b'],
  ['nvidia', 'openai/gpt-oss-20b'],
  ['openrouter', 'recursive/flint-v1.0:free'],
  ['openrouter', 'xingchen-agi/xing4.0-29b-a4b:free'],
  ['openrouter', 'google/gemma-4-26b-a4b-it:free'],
  ['openrouter', 'google/gemma-4-31b-it:free'],
  ['mistral', 'mistral-small-2603'],
  ['zenmux', 'deepseek/deepseek-v4-flash'],
];

async function testText(providerId, model, apiKey) {
  const provider = providers.find(p => p.id === providerId);
  let url, body;
  
  if (providerId === 'google') {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    body = {
      contents: [{ role: 'user', parts: [{ text: 'Reply with exactly FR_TEXT_TEST_OK.' }] }],
      generationConfig: { max_output_tokens: 20 }
    };
  } else {
    url = `${provider.url}/chat/completions`;
    body = {
      model,
      messages: [{ role: 'user', content: 'Reply with exactly FR_TEXT_TEST_OK.' }],
      max_tokens: 20,
    };
  }
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(providerId === 'google' ? {} : { 'Authorization': `Bearer ${apiKey}` }),
        ...(providerId === 'openrouter' ? { 'HTTP-Referer': 'https://freerouter.local', 'X-Title': 'FreeRouter live smoke' } : {}),
      },
      body: JSON.stringify(body),
    });
    
    const data = await response.json();
    
    let passed = false;
    if (providerId === 'google') {
      passed = response.ok && data.candidates?.[0]?.content?.parts?.some?.(p => p.text?.includes('FR_TEXT_TEST_OK'));
    } else {
      passed = response.ok && data.choices?.[0]?.message?.content?.includes('FR_TEXT_TEST_OK');
    }
    
    return { status: response.status, passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 100) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testModel(providerId, model, apiKey) {
  console.log(`\nTesting text for: ${providerId}/${model}`);
  
  const result = await testText(providerId, model, apiKey);
  console.log(`  Text: ${result.passed ? 'PASSED' : 'FAILED'}`);
  if (!result.passed && result.error) {
    console.log(`  Error: ${result.error}`);
  }
  
  return { provider: providerId, model, text: result.passed ? 'passed' : 'failed' };
}

async function main() {
  console.log('Testing experimental models for text recovery...\n');
  console.log('='.repeat(60));
  
  const results = [];
  
  for (const [providerId, model] of modelsToTest) {
    const provider = providers.find(p => p.id === providerId);
    
    for (let i = 1; i <= 9; i++) {
      const keyName = `${provider.prefix}${i}`;
      const apiKey = process.env[keyName];
      
      if (apiKey) {
        const result = await testModel(providerId, model, apiKey);
        results.push(result);
        break;
      }
    }
  }
  
  console.log('\n' + '='.repeat(60));
  console.log('Final Results:');
  console.log(JSON.stringify(results, null, 2));
  
  console.log('\n\nModels with recovered text capability:');
  for (const r of results) {
    if (r.text === 'passed') {
      console.log(`  ${r.provider}/${r.model}: text -> passed`);
    }
  }
}

main().catch(console.error);
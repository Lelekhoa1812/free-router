import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const providers = [
  { id: 'google', prefix: 'GEMINI_API_KEY_', url: 'https://generativelanguage.googleapis.com/v1beta/models' },
  { id: 'nvidia', prefix: 'NVIDIA_NIM_API_KEY_', url: 'https://ai.api.nvidia.com/v1' },
  { id: 'openrouter', prefix: 'OPEN_ROUTER_API_KEY_', url: 'https://openrouter.ai/api/v1' },
];

// READY models with unknown capabilities that need testing
const modelsToTest = [
  // Vision tests for READY models
  ['google', 'gemini-3.5-flash', 'vision'],
  ['google', 'gemini-3.6-flash', 'vision'],
  ['nvidia', 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'vision'],
  ['nvidia', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'vision'],
  ['openrouter', 'dots-studio/dots-3-note-preview:free', 'vision'],
  ['openrouter', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'vision'],
];

const testImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const testDataUri = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

async function testGeminiVision(model, key) {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { text: 'Image test' },
            { inline_data: { mime_type: 'image/png', data: testDataUri } }
          ]
        }],
        generationConfig: { max_output_tokens: 20 }
      })
    });
    const data = await response.json();
    const passed = response.ok && data.candidates?.[0]?.content?.parts?.some?.(p => p.text);
    return { passed, error: passed ? null : JSON.stringify(data.error).slice(0, 80) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testNvidiaVision(model, key) {
  try {
    const response = await fetch('https://ai.api.nvidia.com/v1/chat/completions', {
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
            { type: 'text', text: 'Describe' },
            { type: 'image', image_url: { url: testImage } }
          ]
        }],
        max_tokens: 20,
      })
    });
    const data = await response.json();
    const passed = response.ok && data.choices?.[0]?.message?.content;
    return { passed, error: passed ? null : JSON.stringify(data.error).slice(0, 80) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testOpenrouterVision(model, key) {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://freerouter.local',
        'X-Title': 'FreeRouter live smoke',
      },
      body: JSON.stringify({
        model,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'Describe' },
            { type: 'image', image_url: { url: testImage } }
          ]
        }],
        max_tokens: 20,
      })
    });
    const data = await response.json();
    const passed = response.ok && data.choices?.[0]?.message?.content;
    return { passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 80) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testModel(providerId, model, apiKey, capability) {
  console.log(`\nTesting ${capability} for: ${providerId}/${model}`);
  
  let result;
  if (providerId === 'google') {
    result = await testGeminiVision(model, apiKey);
  } else if (providerId === 'nvidia') {
    result = await testNvidiaVision(model, apiKey);
  } else if (providerId === 'openrouter') {
    result = await testOpenrouterVision(model, apiKey);
  }
  
  console.log(`  ${capability}: ${result.passed ? 'PASSED' : 'FAILED/UNSUPPORTED'}`);
  if (!result.passed && result.error) {
    console.log(`  Error: ${result.error}`);
  }
  
  return { provider: providerId, model, [capability]: result.passed ? 'passed' : 'unsupported' };
}

async function main() {
  console.log('Testing ALL READY models with unknown capabilities...\n');
  console.log('='.repeat(60));
  
  const results = [];
  
  for (const [providerId, model, capability] of modelsToTest) {
    const provider = providers.find(p => p.id === providerId);
    
    for (let i = 1; i <= 9; i++) {
      const keyName = `${provider.prefix}${i}`;
      const apiKey = process.env[keyName];
      
      if (apiKey) {
        const result = await testModel(providerId, model, apiKey, capability);
        results.push(result);
        break;
      }
    }
  }
  
  console.log('\n' + '='.repeat(60));
  console.log('Final Results:');
  console.log(JSON.stringify(results, null, 2));
  
  console.log('\n\nModels to update in catalog.ts:');
  for (const r of results) {
    if (r.vision === 'passed') {
      console.log(`  ${r.provider}/${r.model}: vision -> passed`);
    }
  }
}

main().catch(console.error);
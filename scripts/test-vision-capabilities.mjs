import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const providers = [
  { id: 'google', prefix: 'GEMINI_API_KEY_', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'nvidia', prefix: 'NVIDIA_NIM_API_KEY_', url: 'https://integrate.api.nvidia.com/v1' },
  { id: 'openrouter', prefix: 'OPEN_ROUTER_API_KEY_', url: 'https://openrouter.ai/api/v1' },
];

// Models with unknown vision capability that could join fr-vision
const modelsToTest = [
  ['google', 'gemini-3.1-flash-lite-preview', 'text', 'vision'],
  ['google', 'gemini-3.1-flash-lite', 'text', 'vision'],
  ['google', 'gemini-3.5-flash', 'text', 'vision'],
  ['google', 'gemini-3.6-flash', 'text', 'vision'],
  ['nvidia', 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'text', 'vision'],
  ['nvidia', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'text', 'vision'],
  ['openrouter', 'dots-studio/dots-3-note-preview:free', 'text', 'vision'],
];

const timeout = 60000;

async function testText(providerId, model, apiKey) {
  const provider = providers.find(p => p.id === providerId);
  try {
    const response = await fetch(`${provider.url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(providerId === 'openrouter' ? { 'HTTP-Referer': 'https://freerouter.local', 'X-Title': 'FreeRouter live smoke' } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with exactly FR_TEXT_TEST_OK.' }],
        max_tokens: 64,
      }),
    });
    const data = await response.json();
    const passed = response.ok && data.choices?.[0]?.message?.content?.includes('FR_TEXT_TEST_OK');
    return { status: response.status, passed, error: passed ? null : data.error?.message };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testVision(providerId, model, apiKey) {
  const provider = providers.find(p => p.id === providerId);
  
  // Use a simple 1x1 pixel PNG for vision testing
  const testImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  
  try {
    const url = providerId === 'google'
      ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:vision?max_output_tokens=100&key=${apiKey}`
      : `${provider.url}/chat/completions`;
    
    const body = {
      model,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Describe this image' },
          { type: 'image', image_url: { url: testImage } }
        ]
      }],
      max_tokens: 100,
    };
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(providerId === 'openrouter' ? { 'HTTP-Referer': 'https://freerouter.local', 'X-Title': 'FreeRouter live smoke' } : {}),
      },
      body: JSON.stringify(body),
    });
    
    const data = await response.json();
    
    // Check if vision was accepted
    if (providerId === 'google') {
      // Google uses a different vision endpoint
      const passed = response.ok && (data?.candidates?.[0]?.content?.parts?.some?.(p => p.text) || data?.candidates?.[0]?.content?.role);
      return { status: response.status, passed, error: passed ? null : data.error?.message };
    } else {
      const passed = response.ok && data.choices?.[0]?.message?.content;
      return { status: response.status, passed, error: passed ? null : data.error?.message };
    }
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testModel(providerId, model, apiKey) {
  console.log(`\nTesting: ${providerId}/${model}`);
  
  // Test text first
  const textResult = await testText(providerId, model, apiKey);
  console.log(`  Text: ${textResult.passed ? 'PASSED' : 'FAILED'} ${textResult.error ? `- ${textResult.error}` : ''}`);
  
  // Test vision if text passed
  let visionResult = { passed: false, error: 'skipped' };
  if (textResult.passed) {
    visionResult = await testVision(providerId, model, apiKey);
    console.log(`  Vision: ${visionResult.passed ? 'PASSED' : 'FAILED'} ${visionResult.error ? `- ${visionResult.error}` : ''}`);
  }
  
  return {
    provider: providerId,
    model,
    text: textResult.passed ? 'passed' : 'failed',
    vision: visionResult.passed ? 'passed' : 'unsupported',
    error: visionResult.error || textResult.error,
  };
}

async function main() {
  console.log('Live testing for vision capabilities...\n');
  console.log('=' .repeat(60));
  
  const results = [];
  
  for (const [providerId, model, ...capabilities] of modelsToTest) {
    const provider = providers.find(p => p.id === providerId);
    
    // Try each API key for this provider
    let apiKeyFound = false;
    for (let i = 1; i <= 9; i++) {
      const keyName = `${provider.prefix}${i}`;
      const apiKey = process.env[keyName];
      
      if (apiKey) {
        apiKeyFound = true;
        const result = await testModel(providerId, model, apiKey);
        results.push(result);
        break;
      }
    }
    
    if (!apiKeyFound) {
      console.log(`\nNo API key found for ${providerId} in ${provider.prefix}1-${provider.prefix}9`);
      results.push({
        provider: providerId,
        model,
        error: 'no_api_key',
      });
    }
  }
  
  console.log('\n' + '='.repeat(60));
  console.log('\nResults Summary:');
  console.log(JSON.stringify(results, null, 2));
  
  // Output models that need vision capability update
  console.log('\n\nModels to update in catalog.ts:');
  for (const r of results) {
    if (r.error === 'no_api_key') continue;
    if (r.vision === 'passed') {
      console.log(`  Update vision to 'passed' for ${r.provider}/${r.model}`);
    }
  }
}

main().catch(console.error);
import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const providers = [
  { id: 'google', prefix: 'GEMINI_API_KEY_', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'nvidia', prefix: 'NVIDIA_NIM_API_KEY_', url: 'https://integrate.api.nvidia.com/v1' },
  { id: 'openrouter', prefix: 'OPEN_ROUTER_API_KEY_', url: 'https://openrouter.ai/api/v1' },
];

// Models with unknown tools/schema that need testing
const modelsToTest = [
  ['nvidia', 'nvidia/nemotron-3.5-bolt-e4b'],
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
    return { status: response.status, passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 100) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testTools(providerId, model, apiKey) {
  const provider = providers.find(p => p.id === providerId);
  const toolDefinition = {
    type: 'function',
    function: {
      name: 'test_function',
      description: 'Test function for capability probing.',
      parameters: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
      },
    },
  };
  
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
        messages: [{ role: 'user', content: 'Call test_function with value TEST_TOOLS.' }],
        tools: [toolDefinition],
        tool_choice: 'required',
        max_tokens: 100,
      }),
    });
    const data = await response.json();
    const message = data.choices?.[0]?.message;
    const hasToolCall = message?.tool_calls?.length > 0;
    const passed = response.ok && hasToolCall;
    return { status: response.status, passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 100) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testSchema(providerId, model, apiKey) {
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
        messages: [{ role: 'user', content: 'Return a JSON object with status: "ok".' }],
        max_tokens: 100,
        response_format: { type: 'json_object' },
      }),
    });
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    let passed = false;
    try {
      if (content) {
        const parsed = JSON.parse(content);
        passed = parsed.status === 'ok';
      }
    } catch {}
    return { status: response.status, passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 100) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testModel(providerId, model, apiKey) {
  console.log(`\nTesting: ${providerId}/${model}`);
  
  // Test text first
  const textResult = await testText(providerId, model, apiKey);
  console.log(`  Text: ${textResult.passed ? 'PASSED' : 'FAILED'} ${textResult.error ? `- ${textResult.error}` : ''}`);
  
  let toolsResult = { passed: false, error: 'skipped' };
  let schemaResult = { passed: false, error: 'skipped' };
  
  // Test tools if text passed
  if (textResult.passed) {
    toolsResult = await testTools(providerId, model, apiKey);
    console.log(`  Tools: ${toolsResult.passed ? 'PASSED' : 'FAILED'} ${toolsResult.error ? `- ${toolsResult.error}` : ''}`);
    
    // Test schema if tools passed
    if (toolsResult.passed) {
      schemaResult = await testSchema(providerId, model, apiKey);
      console.log(`  Schema: ${schemaResult.passed ? 'PASSED' : 'FAILED'} ${schemaResult.error ? `- ${schemaResult.error}` : ''}`);
    }
  }
  
  return {
    provider: providerId,
    model,
    text: textResult.passed ? 'passed' : 'failed',
    tools: toolsResult.passed ? 'passed' : (toolsResult.status === 400 || toolsResult.status === 500 ? 'unsupported' : 'failed'),
    schema: schemaResult.passed ? 'passed' : (schemaResult.status === 400 || schemaResult.status === 500 ? 'unsupported' : 'failed'),
  };
}

async function main() {
  console.log('Live testing for tools/schema capabilities...\n');
  console.log('=' .repeat(60));
  
  const results = [];
  
  for (const [providerId, model] of modelsToTest) {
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
}

main().catch(console.error);
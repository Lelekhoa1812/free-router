import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const apiKey = process.env.OPEN_ROUTER_API_KEY_1;
const url = 'https://openrouter.ai/api/v1/chat/completions';

const modelsToTest = [
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'google/gemma-4-26b-a4b-it:free',
  'google/gemma-4-31b-it:free',
];

async function testText(model) {
  console.log(`\n=== TEXT TEST: ${model} ===`);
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
      messages: [{ role: 'user', content: 'Reply with exactly: FR_TEXT_TEST_OK' }],
      max_tokens: 50,
    })
  });
  const data = await response.json();
  const content = data.choices?.[0]?.message?.content || '';
  const passed = content.includes('FR_TEXT_TEST_OK');
  console.log('Status:', response.status);
  console.log('Content:', content.slice(0, 200));
  console.log('Text PASSED:', passed);
  return { passed, status: response.status };
}

async function testTools(model) {
  console.log(`\n=== TOOLS TEST: ${model} ===`);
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
      messages: [{ role: 'user', content: 'Call test_function with value TEST_TOOLS' }],
      tools: [{
        type: 'function',
        function: {
          name: 'test_function',
          description: 'Test function for capability probing.',
          parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] }
        }
      }],
      tool_choice: 'required',
      max_tokens: 100,
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  const message = data.choices?.[0]?.message;
  const hasToolCall = message?.tool_calls?.length > 0;
  console.log('Tools PASSED:', hasToolCall);
  if (!hasToolCall) console.log('Response:', JSON.stringify(data).slice(0, 300));
  return { passed: hasToolCall, status: response.status };
}

async function testSchema(model) {
  console.log(`\n=== SCHEMA TEST: ${model} ===`);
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
      messages: [{ role: 'user', content: 'Return JSON: {"status": "ok"}' }],
      max_tokens: 100,
      response_format: { type: 'json_object' },
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  const content = data.choices?.[0]?.message?.content || '';
  console.log('Content:', content.slice(0, 300));
  let passed = false;
  try {
    const parsed = JSON.parse(content);
    passed = parsed.status === 'ok';
  } catch {}
  console.log('Schema PASSED:', passed);
  return { passed, status: response.status };
}

async function testVision(model) {
  console.log(`\n=== VISION TEST: ${model} ===`);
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
  console.log('Status:', response.status);
  const content = data.choices?.[0]?.message?.content || '';
  console.log('Content:', content.slice(0, 300));
  const passed = content.length > 10;
  console.log('Vision PASSED:', passed);
  return { passed, status: response.status };
}

async function main() {
  for (const model of modelsToTest) {
    console.log('\n' + '='.repeat(60));
    console.log(`TESTING: ${model}`);
    console.log('='.repeat(60));
    
    const textResult = await testText(model);
    const toolsResult = await testTools(model);
    const schemaResult = await testSchema(model);
    const visionResult = await testVision(model);
    
    console.log(`\n=== SUMMARY FOR ${model} ===`);
    console.log(`Text: ${textResult.passed ? 'PASSED' : 'FAILED'}`);
    console.log(`Tools: ${toolsResult.passed ? 'PASSED' : 'FAILED'}`);
    console.log(`Schema: ${schemaResult.passed ? 'PASSED' : 'FAILED'}`);
    console.log(`Vision: ${visionResult.passed ? 'PASSED' : 'FAILED'}`);
  }
}

main().catch(console.error);
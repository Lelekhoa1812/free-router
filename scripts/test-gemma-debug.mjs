import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const apiKey = process.env.GEMINI_API_KEY_1;
const model = 'gemma-4-31b-it';
const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

async function testText() {
  console.log('=== TEXT TEST ===');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: FR_TEXT_TEST_OK' }] }],
      generationConfig: { max_output_tokens: 50 }
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  console.log('Response:', JSON.stringify(data, null, 2).slice(0, 500));
}

async function testTools() {
  console.log('\n=== TOOLS TEST ===');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Call test_function with value TEST_TOOLS' }] }],
      tools: [{
        function_declarations: [{
          name: 'test_function',
          description: 'Test function for capability probing.',
          parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] }
        }]
      }],
      tool_config: { function_calling_config: { mode: 'ANY' } },
      generationConfig: { max_output_tokens: 100 }
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  console.log('Response:', JSON.stringify(data, null, 2).slice(0, 500));
}

async function testSchema() {
  console.log('\n=== SCHEMA TEST ===');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Return JSON: {"status": "ok"}' }] }],
      generationConfig: { 
        max_output_tokens: 100,
        response_mime_type: 'application/json'
      }
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  console.log('Response:', JSON.stringify(data, null, 2).slice(0, 500));
}

async function testVision() {
  console.log('\n=== VISION TEST ===');
  const testDataUri = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { text: 'Describe this image' },
          { inline_data: { mime_type: 'image/png', data: testDataUri } }
        ]
      }],
      generationConfig: { max_output_tokens: 50 }
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  console.log('Response:', JSON.stringify(data, null, 2).slice(0, 500));
}

async function main() {
  await testText();
  await testTools();
  await testSchema();
  await testVision();
}

main().catch(console.error);
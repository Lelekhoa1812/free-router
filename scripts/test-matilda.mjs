import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

// Test Matilda models
const matildaKey = process.env.MATILDA_API_KEY_1;
const matildaUrl = 'https://matilda.maincode.com/api/v1/chat/completions';

async function testMatildaModel(model) {
  console.log(`\n=== TESTING: ${model} via Matilda ===`);
  
  // Text test
  try {
    const response = await fetch(matildaUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${matildaKey}`,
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
  
  // Tools test
  try {
    const response = await fetch(matildaUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${matildaKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Call test_function with value TEST_TOOLS' }],
        tools: [{
          type: 'function',
          function: {
            name: 'test_function',
            description: 'Test function',
            parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] }
          }
        }],
        tool_choice: 'required',
        max_tokens: 100,
      })
    });
    const data = await response.json();
    const hasToolCall = data.choices?.[0]?.message?.tool_calls?.length > 0;
    console.log(`Tools: ${hasToolCall ? 'PASSED' : 'FAILED'} (${response.status})`);
  } catch (e) {
    console.log(`Tools: FAILED - ${e.message}`);
  }
  
  // Schema test
  try {
    const response = await fetch(matildaUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${matildaKey}`,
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
    let passed = false;
    try { passed = JSON.parse(content).status === 'ok'; } catch {}
    console.log(`Schema: ${passed ? 'PASSED' : 'FAILED'} (${response.status})`);
    if (!passed) console.log(`  Response: ${content.slice(0, 100)}`);
  } catch (e) {
    console.log(`Schema: FAILED - ${e.message}`);
  }
  
  // Vision test
  try {
    const testImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const response = await fetch(matildaUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${matildaKey}`,
        'Content-Type': 'application/json',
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
    console.log(`Vision: ${content.length > 10 ? 'PASSED' : 'FAILED'} (${response.status})`);
    if (content.length <= 10) console.log(`  Response: ${content.slice(0, 100)}`);
  } catch (e) {
    console.log(`Vision: FAILED - ${e.message}`);
  }
}

async function main() {
  await testMatildaModel('matilda');
}

main().catch(console.error);
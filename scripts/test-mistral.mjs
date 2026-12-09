import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

// Test Mistral models
const mistralKey = process.env.MISTRAL_API_KEY_1;
const mistralUrl = 'https://api.mistral.ai/v1/chat/completions';

async function testMistralModel(model) {
  console.log(`\n=== TESTING: ${model} ===`);
  
  // Text test
  try {
    const response = await fetch(mistralUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${mistralKey}`,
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
  } catch (e) {
    console.log(`Text: FAILED - ${e.message}`);
  }
  
  // Tools test
  try {
    const response = await fetch(mistralUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${mistralKey}`,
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
    const response = await fetch(mistralUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${mistralKey}`,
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
  } catch (e) {
    console.log(`Schema: FAILED - ${e.message}`);
  }
  
  // Vision test
  try {
    const testImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const response = await fetch(mistralUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${mistralKey}`,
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
    console.log(`Vision: ${content.length > 10 ? 'PASSED' : 'FAILED'} (${response.status})`);
  } catch (e) {
    console.log(`Vision: FAILED - ${e.message}`);
  }
}

async function main() {
  // Test Mistral small 2603 (experimental)
  await testMistralModel('mistral-small-2603');
  
  // Test other Mistral models
  await testMistralModel('ministral-8b-2512');
  await testMistralModel('ministral-14b-2512');
}

main().catch(console.error);
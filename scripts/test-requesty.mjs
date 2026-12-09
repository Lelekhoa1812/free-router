import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

// Test via Requesty (has many models)
const requestyKey = process.env.REQUESTY_API_KEY_1;
const requestyUrl = 'https://api.requesty.ai/v1/chat/completions';

const modelsToTest = [
  'deepseek/deepseek-v4-flash',
  'google/gemma-4-26b-a4b-it',
  'google/gemma-4-31b-it',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
];

async function testModel(model) {
  console.log(`\n=== TESTING: ${model} via Requesty ===`);
  
  // Text test
  try {
    const response = await fetch(requestyUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${requestyKey}`,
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
    if (!content.includes('FR_TEXT_TEST_OK')) console.log(`  Response: ${content.slice(0, 100)}`);
  } catch (e) {
    console.log(`Text: FAILED - ${e.message}`);
  }
  
  // Tools test
  try {
    const response = await fetch(requestyUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${requestyKey}`,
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
    if (!hasToolCall) console.log(`  Response: ${JSON.stringify(data).slice(0, 200)}`);
  } catch (e) {
    console.log(`Tools: FAILED - ${e.message}`);
  }
  
  // Schema test
  try {
    const response = await fetch(requestyUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${requestyKey}`,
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
    const response = await fetch(requestyUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${requestyKey}`,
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
  for (const model of modelsToTest) {
    await testModel(model);
    await new Promise(r => setTimeout(r, 2000));
  }
}

main().catch(console.error);
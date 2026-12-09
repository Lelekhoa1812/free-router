import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const providers = [
  { id: 'google', prefix: 'GEMINI_API_KEY_', url: 'https://generativelanguage.googleapis.com/v1beta/models' },
];

// Test google/gemma-4-31b-it which passed text test
const modelToTest = ['google', 'gemma-4-31b-it'];

async function testText(model, key) {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with exactly FR_TEXT_TEST_OK.' }] }],
        generationConfig: { max_output_tokens: 20 }
      })
    });
    const data = await response.json();
    const passed = response.ok && data.candidates?.[0]?.content?.parts?.some?.(p => p.text?.includes('FR_TEXT_TEST_OK'));
    return { status: response.status, passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 100) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testTools(model, key) {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    const toolDefinition = {
      function_declarations: [{
        name: 'test_function',
        description: 'Test function for capability probing.',
        parameters: {
          type: 'object',
          properties: { value: { type: 'string' } },
          required: ['value'],
        },
      }]
    };
    
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Call test_function with value TEST_TOOLS.' }] }],
        tools: [toolDefinition],
        tool_config: { function_calling_config: { mode: 'ANY' } },
        generationConfig: { max_output_tokens: 100 }
      })
    });
    const data = await response.json();
    const functionCalls = data.candidates?.[0]?.content?.parts?.filter?.(p => p.functionCall);
    const passed = response.ok && functionCalls?.length > 0;
    return { status: response.status, passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 100) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function testSchema(model, key) {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Return a JSON object with status: "ok".' }] }],
        generationConfig: { 
          max_output_tokens: 100,
          response_mime_type: 'application/json'
        }
      })
    });
    const data = await response.json();
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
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

async function testVision(model, key) {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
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
        generationConfig: { max_output_tokens: 20 }
      })
    });
    const data = await response.json();
    const passed = response.ok && data.candidates?.[0]?.content?.parts?.some?.(p => p.text);
    return { status: response.status, passed, error: passed ? null : JSON.stringify(data.error || data).slice(0, 100) };
  } catch (error) {
    return { passed: false, error: error.message };
  }
}

async function main() {
  const [providerId, model] = modelToTest;
  const provider = providers.find(p => p.id === providerId);
  
  console.log(`Testing all capabilities for: ${providerId}/${model}`);
  console.log('='.repeat(60));
  
  for (let i = 1; i <= 9; i++) {
    const keyName = `${provider.prefix}${i}`;
    const apiKey = process.env[keyName];
    
    if (apiKey) {
      console.log(`Using ${keyName}`);
      
      // Test text
      const textResult = await testText(model, apiKey);
      console.log(`\nText: ${textResult.passed ? 'PASSED' : 'FAILED'}`);
      if (!textResult.passed) console.log(`  Error: ${textResult.error}`);
      
      // Test tools
      const toolsResult = await testTools(model, apiKey);
      console.log(`\nTools: ${toolsResult.passed ? 'PASSED' : 'FAILED'}`);
      if (!toolsResult.passed) console.log(`  Error: ${toolsResult.error}`);
      
      // Test schema
      const schemaResult = await testSchema(model, apiKey);
      console.log(`\nSchema: ${schemaResult.passed ? 'PASSED' : 'FAILED'}`);
      if (!schemaResult.passed) console.log(`  Error: ${schemaResult.error}`);
      
      // Test vision
      const visionResult = await testVision(model, apiKey);
      console.log(`\nVision: ${visionResult.passed ? 'PASSED' : 'FAILED'}`);
      if (!visionResult.passed) console.log(`  Error: ${visionResult.error}`);
      
      break;
    }
  }
}

main().catch(console.error);
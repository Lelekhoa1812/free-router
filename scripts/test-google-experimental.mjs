import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const apiKey = process.env.GEMINI_API_KEY_1;
const modelsToTest = [
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-flash-lite-latest',
];

async function testModel(model) {
  console.log(`\n=== TESTING: ${model} via Google AI Studio ===`);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  
  // Text test
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: FR_TEXT_TEST_OK' }] }],
        generationConfig: { max_output_tokens: 50 }
      })
    });
    const data = await response.json();
    const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    const passed = fullText.includes('FR_TEXT_TEST_OK');
    console.log(`Text: ${passed ? 'PASSED' : 'FAILED'} (${response.status})`);
    if (!passed) console.log(`  Response: ${fullText.slice(0, 200)}`);
  } catch (e) {
    console.log(`Text: FAILED - ${e.message}`);
  }
  
  // Tools test
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Call test_function with value TEST_TOOLS' }] }],
        tools: [{ function_declarations: [{ name: 'test_function', description: 'Test function', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } }] }],
        tool_config: { function_calling_config: { mode: 'ANY' } },
        generationConfig: { max_output_tokens: 100 }
      })
    });
    const data = await response.json();
    const functionCalls = data.candidates?.[0]?.content?.parts?.filter?.(p => p.functionCall);
    const passed = functionCalls?.length > 0;
    console.log(`Tools: ${passed ? 'PASSED' : 'FAILED'} (${response.status})`);
    if (!passed) console.log(`  Response: ${JSON.stringify(data).slice(0, 200)}`);
  } catch (e) {
    console.log(`Tools: FAILED - ${e.message}`);
  }
  
  // Schema test
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Return JSON: {"status": "ok"}' }] }],
        generationConfig: { max_output_tokens: 100, response_mime_type: 'application/json' }
      })
    });
    const data = await response.json();
    const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    let passed = false;
    try { const jsonMatch = fullText.match(/\{[\s\S]*\}/); if (jsonMatch) passed = JSON.parse(jsonMatch[0]).status === 'ok'; } catch {}
    console.log(`Schema: ${passed ? 'PASSED' : 'FAILED'} (${response.status})`);
    if (!passed) console.log(`  Response: ${fullText.slice(0, 200)}`);
  } catch (e) {
    console.log(`Schema: FAILED - ${e.message}`);
  }
  
  // Vision test
  try {
    const testDataUri = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Describe this image' }, { inline_data: { mime_type: 'image/png', data: testDataUri } }] }],
        generationConfig: { max_output_tokens: 50 }
      })
    });
    const data = await response.json();
    const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    const passed = fullText.length > 10;
    console.log(`Vision: ${passed ? 'PASSED' : 'FAILED'} (${response.status})`);
    if (!passed) console.log(`  Response: ${fullText.slice(0, 200)}`);
  } catch (e) {
    console.log(`Vision: FAILED - ${e.message}`);
  }
}

async function main() {
  for (const model of modelsToTest) {
    await testModel(model);
    await new Promise(r => setTimeout(r, 3000));
  }
}

main().catch(console.error);
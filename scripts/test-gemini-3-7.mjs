import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const apiKey = process.env.GEMINI_API_KEY_1;
const model = 'gemini-3.7-flash';
const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

// Test text more carefully
async function testText() {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: FR_TEXT_TEST_OK' }] }],
      generationConfig: { max_output_tokens: 200 }
    })
  });
  const data = await response.json();
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  console.log('Full text response:', fullText.slice(0, 500));
  const passed = fullText.includes('FR_TEXT_TEST_OK');
  console.log('Text PASSED:', passed);
  return { passed, status: response.status };
}

async function testTools() {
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
  console.log('Tools PASSED:', passed);
  console.log('Function calls:', JSON.stringify(functionCalls, null, 2).slice(0, 300));
  return { passed, status: response.status };
}

async function testSchema() {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Return JSON: {"status": "ok"}' }] }],
      generationConfig: { max_output_tokens: 200, response_mime_type: 'application/json' }
    })
  });
  const data = await response.json();
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  console.log('Full schema response:', fullText.slice(0, 500));
  let passed = false;
  try { const jsonMatch = fullText.match(/\{[\s\S]*\}/); if (jsonMatch) passed = JSON.parse(jsonMatch[0]).status === 'ok'; } catch {}
  console.log('Schema PASSED:', passed);
  return { passed, status: response.status };
}

async function testVision() {
  const testDataUri = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Describe this image' }, { inline_data: { mime_type: 'image/png', data: testDataUri } }] }],
      generationConfig: { max_output_tokens: 200 }
    })
  });
  const data = await response.json();
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  console.log('Full vision response:', fullText.slice(0, 500));
  const passed = fullText.length > 10;
  console.log('Vision PASSED:', passed);
  return { passed, status: response.status };
}

async function main() {
  console.log('=== DETAILED TEST: gemini-3.7-flash ===');
  const textResult = await testText();
  console.log('');
  const toolsResult = await testTools();
  console.log('');
  const schemaResult = await testSchema();
  console.log('');
  const visionResult = await testVision();
  
  console.log('\n=== SUMMARY ===');
  console.log('Text:', textResult.passed ? 'PASSED' : 'FAILED');
  console.log('Tools:', toolsResult.passed ? 'PASSED' : 'FAILED');
  console.log('Schema:', schemaResult.passed ? 'PASSED' : 'FAILED');
  console.log('Vision:', visionResult.passed ? 'PASSED' : 'FAILED');
}

main().catch(console.error);
import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const apiKey = process.env.GEMINI_API_KEY_1;
const model = 'gemma-4-31b-it';
const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

async function testText() {
  console.log('=== TEXT TEST (full) ===');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: FR_TEXT_TEST_OK' }] }],
      generationConfig: { max_output_tokens: 200 }
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
  console.log('Full response:', fullText);
  const hasExactMatch = fullText.includes('FR_TEXT_TEST_OK');
  console.log('Contains exact test string:', hasExactMatch);
  return { passed: hasExactMatch };
}

async function testTools() {
  console.log('\n=== TOOLS TEST (full) ===');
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
  const functionCalls = data.candidates?.[0]?.content?.parts?.filter?.(p => p.functionCall);
  const hasToolCall = functionCalls?.length > 0;
  console.log('Has function call:', hasToolCall);
  console.log('Function call:', JSON.stringify(functionCalls, null, 2).slice(0, 300));
  return { passed: hasToolCall };
}

async function testSchema() {
  console.log('\n=== SCHEMA TEST (full) ===');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Return JSON: {"status": "ok"}' }] }],
      generationConfig: { 
        max_output_tokens: 200,
        response_mime_type: 'application/json'
      }
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
  console.log('Full response:', fullText);
  let hasValidJson = false;
  try {
    const jsonMatch = fullText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      hasValidJson = parsed.status === 'ok';
    }
  } catch {}
  console.log('Has valid JSON with status ok:', hasValidJson);
  return { passed: hasValidJson };
}

async function testVision() {
  console.log('\n=== VISION TEST (full) ===');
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
      generationConfig: { max_output_tokens: 200 }
    })
  });
  const data = await response.json();
  console.log('Status:', response.status);
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
  console.log('Full response:', fullText.slice(0, 500));
  const hasContent = fullText.length > 10;
  console.log('Has content:', hasContent);
  return { passed: hasContent };
}

async function main() {
  const textResult = await testText();
  const toolsResult = await testTools();
  const schemaResult = await testSchema();
  const visionResult = await testVision();
  
  console.log('\n\n=== FINAL RESULTS ===');
  console.log('Text:', textResult.passed ? 'PASSED' : 'FAILED');
  console.log('Tools:', toolsResult.passed ? 'PASSED' : 'FAILED');
  console.log('Schema:', schemaResult.passed ? 'PASSED' : 'FAILED');
  console.log('Vision:', visionResult.passed ? 'PASSED' : 'FAILED');
}

main().catch(console.error);
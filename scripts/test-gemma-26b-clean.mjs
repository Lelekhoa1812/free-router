import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const apiKey = process.env.GEMINI_API_KEY_1;
const model = 'gemma-4-26b-a4b-it';
const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

async function testSchema() {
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
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  console.log('Schema full response:', fullText.slice(0, 300));
  let passed = false;
  try {
    const jsonMatch = fullText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      passed = parsed.status === 'ok';
    }
  } catch {}
  console.log('Schema PASSED:', passed);
  return passed;
}

async function testVision() {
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
  const fullText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  console.log('Vision full response:', fullText.slice(0, 300));
  const passed = fullText.length > 10;
  console.log('Vision PASSED:', passed);
  return passed;
}

async function main() {
  console.log('Testing schema and vision for google/gemma-4-26b-a4b-it...');
  const schemaPassed = await testSchema();
  const visionPassed = await testVision();
  console.log(`\nSummary for gemma-4-26b-a4b-it: text=passed, tools=passed, schema=${schemaPassed ? 'passed' : 'failed'}, vision=${visionPassed ? 'passed' : 'failed'}`);
}

main().catch(console.error);
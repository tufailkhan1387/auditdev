/**
 * Unicode CSV Import Diagnostic
 * Run: node test_unicode_import.js
 * Tests that Arabic, French, and Urdu text survive the decoding pipeline intact.
 */
const iconv = require('iconv-lite');

function decodeBuffer(rawBuffer) {
  let buffer = Buffer.from(rawBuffer); // copy

  // 1. Strip BOMs
  if (buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
    buffer = buffer.slice(3);
    console.log('  [BOM] Stripped UTF-8 BOM');
  } else if (buffer[0] === 0xFF && buffer[1] === 0xFE) {
    buffer = buffer.slice(2);
    console.log('  [BOM] Stripped UTF-16 LE BOM');
  }

  // 2. Try UTF-8 first
  const utf8Attempt = buffer.toString('utf8');
  if (!utf8Attempt.includes('\uFFFD')) {
    console.log('  [Encoding] UTF-8 (clean)');
    return utf8Attempt;
  }

  // 3. UTF-8 failed — byte scan
  let arabicByteCount = 0, westernByteCount = 0;
  for (let i = 0; i < buffer.length; i++) {
    const b = buffer[i];
    if (b > 0x7F) {
      if ((b >= 0xC1 && b <= 0xDA) || b === 0xC0 || (b >= 0xDB && b <= 0xDF)) arabicByteCount++;
      else if (b >= 0x80 && b <= 0xBF) westernByteCount++;
    }
  }
  const encoding = arabicByteCount > westernByteCount ? 'windows-1256' : 'windows-1252';
  console.log(`  [Encoding] ${encoding} (arabic bytes:${arabicByteCount}, western:${westernByteCount})`);
  return iconv.decode(buffer, encoding);
}

// --- TEST 1: UTF-8 file (should work perfectly) ---
console.log('\n=== TEST 1: UTF-8 encoded CSV ===');
const utf8Content = 'category_id,task_details\n1,English: Check system\n2,French: Vérifier les lumières\n3,Arabic: جدول متابعة وتحديث DDM\n4,Urdu: کام کی تفصیل\n';
const utf8Buffer = Buffer.from(utf8Content, 'utf8');
const result1 = decodeBuffer(utf8Buffer);
console.log('Result:', result1);
console.log('✅ Arabic present:', result1.includes('جدول'));
console.log('✅ French present:', result1.includes('Vérifier'));
console.log('✅ Urdu present:', result1.includes('کام'));

// --- TEST 2: UTF-8 with BOM (Excel "Save as UTF-8 CSV") ---
console.log('\n=== TEST 2: UTF-8 with BOM (Excel) ===');
const bom = Buffer.from([0xEF, 0xBB, 0xBF]);
const utf8BomBuffer = Buffer.concat([bom, utf8Buffer]);
const result2 = decodeBuffer(utf8BomBuffer);
console.log('✅ Arabic present:', result2.includes('جدول'));
console.log('✅ French present:', result2.includes('Vérifier'));

// --- TEST 3: Windows-1256 (Arabic ANSI from old Excel) ---
console.log('\n=== TEST 3: Windows-1256 ANSI (old Arabic Excel) ===');
const arabicOnlyContent = 'category_id,task_details\n1,Arabic: ';
const arabicWord = iconv.encode('جدول متابعة', 'windows-1256');
const w1256Buffer = Buffer.concat([Buffer.from(arabicOnlyContent, 'ascii'), arabicWord, Buffer.from('\n')]);
const result3 = decodeBuffer(w1256Buffer);
console.log('Result:', result3);
console.log('✅ Arabic decoded:', result3.includes('جدول'));

console.log('\n=== ALL TESTS COMPLETE ===');
console.log('If all ✅ pass, the encoding fix is working correctly.');
console.log('Restart your backend server and re-import your CSV file.\n');

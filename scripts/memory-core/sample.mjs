// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 19, thresholds T31 to T33); living-docs-exempt — see the plan
// `mg memory sample`: a small made-up vault (a bakery, no real person) so that every tab of the app has something to show on the first run.
// It plants exactly the things the engine looks for: 3 broken links, 2 pairs of identical notes, old notes (one of them linked from four others), 3 pairs of notes that
// give different numbers for the same thing, 1 fact with two values at once, a fresh and a stale learned skill, and 3 notes written today.
// Nothing here is read from the person's machine and nothing leaves it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { scanText } from '../policy-checks/lib/secret-scan.mjs';
import { createCaptureKg } from './tier0/capture-kg.mjs';
import { configFile } from './vault-config.mjs';

export const MARKER = '.memorygrid-sample';
export const SAMPLE_NAME = 'sample';
export const defaultSampleDir = (home = os.homedir()) => path.join(home, 'MemoryGrid-sample');
const DAY_MS = 86_400_000;

const BUTTER = 'Bơ lạt phải để trong tủ lạnh ở 4 độ, bọc kín để không hút mùi, và lấy ra trước khi làm bánh khoảng 30 phút cho bơ mềm vừa đủ để đánh.';
const SHUTDOWN = '# Quy trình đóng cửa\n\nKhóa két, tắt lò nướng, kiểm tra tủ lạnh, lau quầy, ghi số bánh còn lại vào sổ, tắt đèn và khóa cửa sau cùng. Người đóng cửa nhắn vào nhóm khi xong.';
const CAKE = '# Bánh bông lan trứng\n\nĐánh trứng với đường đến khi bông, trộn bột nhẹ tay, đổ khuôn và nướng ở 170 độ trong 35 phút. Để nguội hẳn trước khi cắt, bánh sẽ giữ được độ xốp.';

// [path, text, age in days (omitted: written now)]. Plain markdown, no frontmatter: this is what an ordinary vault looks like.
const NOTES = [
  // three pairs that say the same thing with different numbers (the engine's "may disagree")
  ['van-hanh/gio-mo-cua.md', 'Tiệm mở cửa lúc 6 giờ sáng mỗi ngày để kịp bán bánh mì nóng cho khách đi làm sớm, tiệm đóng cửa khi bánh trong quầy đã bán hết hoặc vào buổi tối.', 40],
  ['van-hanh/lich-mo-cua-moi.md', 'Giờ mở cửa của tiệm là 7 giờ sáng mỗi ngày, mở sớm để kịp bán bánh mì nóng cho khách đi làm, tiệm đóng cửa khi bánh trong quầy đã bán hết hoặc vào buổi tối.', 20],
  ['van-hanh/phi-giao-hang.md', 'Phí giao hàng trong nội thành là 20000 đồng cho mỗi đơn, khách ở ngoài nội thành báo trước để tiệm tính thêm phí theo quãng đường và thời gian giao.', 60],
  ['khach-hang/bang-gia-giao-hang.md', 'Giao hàng trong nội thành tính phí 25000 đồng cho mỗi đơn, khách ở ngoài nội thành cần báo trước để tiệm tính thêm phí theo quãng đường và thời gian giao hàng.', 25],
  ['van-hanh/dat-banh-truoc.md', 'Bánh kem đặt riêng cần báo trước 2 ngày để thợ có thời gian làm cốt bánh, trang trí và kiểm tra, đơn gấp hơn thì gọi tiệm hỏi trước khi chuyển tiền cọc.', 50],
  ['khach-hang/thoi-gian-nhan-don.md', 'Đơn bánh kem đặt riêng cần báo trước 3 ngày để thợ có thời gian làm cốt bánh, trang trí và kiểm tra, đơn gấp hơn thì gọi tiệm hỏi trước khi chuyển tiền cọc.', 15],
  // a group of three that agree (same numbers): a repeated note, not a disagreement
  ['cong-thuc/bao-quan-bo.md', BUTTER, 70],
  ['van-hanh/cat-bo-trong-tu-lanh.md', 'Giữ bơ lạt trong tủ lạnh ở 4 độ, bọc thật kín để bơ không hút mùi, và lấy bơ ra trước khi làm bánh khoảng 30 phút để bơ mềm vừa đủ cho việc đánh bơ.', 35],
  ['nhat-ky/tuan-10.md', 'Tuần này bơ lạt cất trong tủ lạnh ở 4 độ và bọc kín, lấy ra trước khi làm bánh khoảng 30 phút cho mềm, nhờ vậy bơ đánh lên mịn và không bị mùi lạ từ tủ lạnh.', 12],
  // two pairs of identical notes
  ['cong-thuc/banh-bong-lan.md', CAKE, 30],
  ['nhap/banh-bong-lan-ban-sao.md', CAKE, 30],
  ['van-hanh/quy-trinh-dong-cua.md', SHUTDOWN, 400],
  ['nhat-ky/quy-trinh-dong-cua-cu.md', SHUTDOWN, 400],
  // old notes; the first one is linked from four notes below
  ['van-hanh/nha-cung-cap-bot.md', '# Nhà cung cấp bột\n\nBột mì lấy từ một xưởng xay nhỏ ở ngoại thành, giao vào sáng thứ hai và thứ năm. Khi hết hàng thì hỏi xưởng bên cạnh, hai nơi bột gần giống nhau nhưng độ ẩm khác.', 520],
  ['cong-thuc/mon-cu-khong-ban.md', 'Bánh nhân đậu xanh và bánh su sữa nóng là hai món tiệm đã ngừng bán từ lâu vì ít người mua, công thức còn giữ lại để khi có dịp làm bán lại theo mùa.', 460],
  ['khach-hang/khach-quen-2024.md', 'Danh sách khách quen năm ngoái: nhóm hàng xóm hay mua bánh mì sáng, một công ty gần đó đặt bánh họp mỗi tháng, và hai lớp mẫu giáo đặt bánh sinh nhật cho các bé.', 330],
  ['y-tuong/ban-online-thu.md', 'Thử bán bánh qua trang mạng xã hội của tiệm: đăng ảnh bánh mới mỗi sáng, nhận đơn qua tin nhắn, giao trong ngày. Chưa làm vì chưa có người trả lời tin nhắn đều đặn.', 290],
  ['nhat-ky/thang-3-cu.md', 'Tháng ba tiệm sửa lại quầy kính, đổi bảng giá mới và thay tủ lạnh trưng bày. Doanh thu giảm trong tuần sửa nhưng khách quen vẫn ghé mua mang đi.', 380],
  // three notes with one broken link each
  ['y-tuong/mo-chi-nhanh.md', 'Ý tưởng mở thêm một chi nhánh nhỏ gần trường học để bán bánh mì và bánh ngọt buổi sáng. Cần xem mặt bằng trước, xem [[mat-bang-quan-ba]] rồi mới tính chuyện thuê.', 45],
  ['khach-hang/don-lon.md', 'Khi có đơn lớn cho công ty hoặc tiệc cưới, tiệm báo giá riêng theo số lượng bánh, tham khảo [[bang-gia-si]] để biết mức giảm cho đơn nhiều chiếc.', 18],
  ['nhat-ky/tuan-12.md', 'Tuần này bán tốt vào cuối tuần nhờ bánh theo mùa, cần ghi lại số liệu để so với tuần trước, xem [[bao-cao-doanh-thu]] khi người phụ trách sổ sách làm xong.', 5],
  // notes that link to the old supplier note
  ['cong-thuc/banh-mi-ngot.md', '# Bánh mì ngọt\n\nBột mì lấy theo [[nha-cung-cap-bot]], nhào với sữa tươi và men nở, ủ cho phồng gấp đôi rồi chia viên nhỏ, nướng đến khi vỏ vàng nâu và thơm mùi sữa.', 55],
  ['cong-thuc/banh-su-kem.md', '# Bánh su kem\n\nVỏ su làm từ bột của [[nha-cung-cap-bot]], nấu bột với bơ và nước, trộn trứng từng chút một đến khi bột bóng mịn rồi bóp thành từng cục tròn và nướng cho phồng.', 80],
  ['cong-thuc/tart-trung.md', '# Tart trứng\n\nVỏ tart nhào bột lạnh từ [[nha-cung-cap-bot]], ép vào khuôn nhỏ, rót hỗn hợp trứng sữa ngọt nhẹ rồi nướng đến khi mặt tart chín vàng và hơi rung khi lắc.', 95],
  ['cong-thuc/banh-quy-bo.md', '# Bánh quy bơ\n\nBột lấy ở [[nha-cung-cap-bot]], trộn cùng bơ mềm và đường bột, cán mỏng và cắt khuôn hình ngôi sao, nướng giòn rồi để nguội trên lưới trước khi xếp hộp.', 110],
  // everything else: different topics, so that nothing else is flagged
  ['van-hanh/thiet-bi-lo-nuong.md', 'Lò nướng lớn có hai tầng, tầng trên nóng hơn nên đặt bánh quy ở tầng dưới. Mỗi tháng thợ kỹ thuật đến kiểm tra điện trở và quạt, tiệm ghi lại ngày kiểm tra gần nhất.', 75],
  ['van-hanh/ve-sinh-hang-tuan.md', 'Chiều chủ nhật cả tiệm dọn dẹp lớn: cọ rửa khay inox, lau kính trưng bày, đổ rác nhà bếp, xịt khử mùi cống và kiểm tra bẫy chuột ở kho chứa bao bì.', 85],
  ['van-hanh/thanh-toan-qr.md', 'Khách trả tiền bằng mã QR dán ở quầy hoặc tiền mặt. Cuối ngày người thu ngân đối chiếu tin nhắn ngân hàng với sổ bán hàng, chênh lệch nào cũng ghi chú rõ nguyên nhân.', 65],
  ['van-hanh/nhan-vien-ca-sang.md', 'Ca sáng gồm một thợ làm bánh, một người đứng quầy và một người giao hàng. Thợ chính đến sớm nhất để nhóm lò, người đứng quầy sắp bánh lên kệ trước khi mở cửa.', 100],
  ['khach-hang/khach-an-chay.md', 'Một số khách ăn chay hỏi bánh không trứng không sữa. Tiệm có bánh mì ngọt làm với sữa hạt và vài loại bánh quy dùng dầu thay bơ, nhớ dán nhãn riêng để khách khỏi phải hỏi.', 58],
  ['khach-hang/gop-y-khach.md', 'Khách góp ý bánh su kem hơi ngọt, muốn có hộp nhỏ để mang đi làm và nhiều chỗ ngồi hơn vào giờ cao điểm. Ghi lại để bàn trong buổi họp cuối tháng.', 22],
  ['y-tuong/banh-theo-mua.md', 'Làm bánh theo mùa: mùa xoài có bánh kem xoài, mùa lạnh có bánh gừng và bánh bí đỏ. Mỗi mùa chọn ba món, chụp ảnh đẹp và dán bảng giới thiệu ngay trước quầy.', 33],
  ['y-tuong/hop-qua-tet.md', 'Hộp quà Tết gồm bánh quy bơ, mứt gừng và trà thảo mộc. Bắt đầu nhận đặt trước từ giữa tháng Chạp, cần chọn hộp giấy cứng và dây ruy băng đỏ từ sớm.', 150],
  ['nhat-ky/tuan-11.md', 'Tuần này thợ mới học cách nhào bột ủ lạnh, bánh ra lò đều tay hơn. Người đứng quầy báo khách hỏi nhiều về bánh không đường, cần thử công thức vào tuần sau.', 8],
  // a folder imported earlier, so the preview of "to-import" shows a file that is already there and is not copied over
  ['imported/to-import/danh-sach-dung-cu.md', '# Danh sách dụng cụ\n\nKhuôn tròn, túi bắt kem, cây cán bột và cân điện tử, chép từ sổ tay cũ của thợ chính khi mới mở tiệm. Chưa kiểm kê lại từ đó đến giờ.', 28],
];

const SKILLS = (nodeVersion) => [
  ['skills-learned/node-tong-quan/SKILL.md', `---\nname: node-tong-quan\ndescription: Chạy các đoạn lệnh Node.js nhỏ để xử lý văn bản. Dùng khi người dùng nhắc Node hoặc muốn đổi một tệp văn bản bằng đoạn mã ngắn.\nmetadata:\n  source_kind: "cli"\n  binary: "node"\n  pinned: "${nodeVersion}"\n  proof: "ran"\n---\n\n# Node cho việc nhỏ\n\nChạy \`node -e "..."\` cho đoạn mã ngắn, hoặc \`node tệp.mjs\` cho đoạn dài hơn.\n\n## Install\n\nCài Node.js từ trang chủ rồi kiểm tra bằng \`node --version\`.\n`, 3],
  ['skills-learned/node-ban-cu/SKILL.md', '---\nname: node-ban-cu\ndescription: Cách dùng Node.js bản 1.0.0 để chạy đoạn mã. Dùng làm ví dụ về một skill học từ lâu, nguồn đã đổi phiên bản từ khi học.\nmetadata:\n  source_kind: "cli"\n  binary: "node"\n  pinned: "1.0.0"\n  proof: "ran"\n---\n\n# Node bản cũ\n\nSkill này ghim phiên bản 1.0.0 nên bảng kỹ năng báo nó đã cũ so với Node đang cài.\n\n## Install\n\nCài Node.js từ trang chủ.\n', 200],
];

const IMPORT = [
  ['banh-bong-lan.md', '# Bánh bông lan (bản của người bạn)\n\nBản khác của công thức bánh bông lan, ghi lại từ một người bạn làm bánh: dùng thêm một chút bột nở, nướng thấp lửa hơn và cho bánh nghỉ trong lò đã tắt vài phút.\n'],
  ['mon-thu-moi.md', '# Món thử mới\n\nBánh cuộn matcha, kem phô mai và bánh chuối nướng là ba món đang thử cho thực đơn tháng sau. Cần thử ba lần, ghi vị và độ ngọt, rồi hỏi vài khách quen trước khi bán.\n'],
  ['danh-sach-dung-cu.md', '# Danh sách dụng cụ\n\nKhuôn tròn, khuôn vuông, túi bắt kem, cây cán bột, lưới để nguội, cân điện tử và nhiệt kế lò. Cuối năm kiểm kê và thay những cái đã cong hoặc mòn.\n'],
];

// Eight facts: one ended, and two values for one subject and predicate at once (the engine's "facts that disagree").
const FACTS = [
  ['Tiệm Mai', 'mở cửa lúc', '6 giờ sáng', '2024-01-10'],
  ['Tiệm Mai', 'mở cửa lúc', '7 giờ sáng', '2025-03-02'],
  ['Tiệm Mai', 'bán bằng', 'tiền mặt và mã QR', '2024-06-01'],
  ['Chị Hoa', 'phụ trách', 'quầy bánh', '2024-02-01'],
  ['Anh Nam', 'phụ trách', 'giao hàng', '2024-02-01', '2025-01-31'],
  ['Xưởng bột Đông', 'giao bột vào', 'thứ hai và thứ năm', '2023-09-01'],
  ['Bánh su kem', 'là món bán chạy nhất của', 'Tiệm Mai', '2024-05-01'],
  ['Lò nướng lớn', 'được kiểm tra', 'mỗi tháng một lần', '2024-04-01'],
];

const RECENT = [
  'Hôm nay thử công thức bánh gừng cho mùa lạnh: thêm gừng tươi nạo, ít quế, nướng vừa lửa. Thơm và cay nhẹ, nên làm thử một mẻ nhỏ cho khách nếm.',
  'Một khách hỏi bánh sinh nhật không bơ cho bé bị dị ứng sữa. Cần xem lại nguyên liệu và hỏi thợ chính xem có làm được bằng dầu thực vật không.',
  'Họp đầu tuần: quyết định đổi chỗ để khay bánh mì lên kệ giữa, bánh ngọt xuống kệ thấp cho trẻ em dễ nhìn, và thử đặt một bảng nhỏ ghi món trong ngày.',
];

export const SAMPLE_COUNTS = { brokenLinks: 3, duplicateGroups: 2, conflictPairs: 3, factConflicts: 1, facts: FACTS.length, importFiles: IMPORT.length };

function files(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out;
}

function put(root, rel, text, ageDays, now) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text.endsWith('\n') ? text : `${text}\n`, { flag: 'w' });
  if (ageDays !== undefined) {
    const when = new Date(now.getTime() - ageDays * DAY_MS);
    fs.utimesSync(abs, when, when);
  }
}

/** The text of every file of the sample, for the secret check and for the tests. The facts and today's notes are written through the engine's own writers. */
export function sampleTexts(nodeVersion = process.versions.node) {
  return [...NOTES.map((n) => n[1]), ...SKILLS(nodeVersion).map((n) => n[1]), ...IMPORT.map((n) => n[1]), ...RECENT, ...FACTS.flat().filter((v) => typeof v === 'string')];
}

function readManifest(into) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(into, MARKER), 'utf8')).files;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Writes the sample into `into`: a folder that does not exist, is empty, or already holds a sample (then only the sample's own files are replaced). */
export function writeSample({ into, now = new Date(), nodeVersion = process.versions.node }) {
  const target = path.resolve(into);
  const marked = fs.existsSync(path.join(target, MARKER));
  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) throw new Error(`${target} is not a folder`);
    if (!marked && fs.readdirSync(target).length > 0) throw new Error(`${target} is not empty and is not a sample vault: choose an empty folder (nothing was written)`);
  }
  for (const text of sampleTexts(nodeVersion)) {
    const found = scanText(text).findings;
    if (found.length) throw new Error(`the sample holds text that looks like a secret (${found[0].rule}); nothing was written`);
  }
  fs.mkdirSync(target, { recursive: true });
  for (const rel of readManifest(target)) fs.rmSync(path.join(target, rel), { force: true });
  const vault = path.join(target, 'notes');
  for (const [rel, text, age] of NOTES) put(vault, rel, text, age, now);
  for (const [rel, text, age] of SKILLS(nodeVersion)) put(vault, rel, text, age, now);
  for (const [rel, text] of IMPORT) put(target, `to-import/${rel}`, text, undefined, now);
  const ck = createCaptureKg({ root: vault, reindexPaths: () => [] });
  // multi: the sample plants one fact with two open values on purpose, to show what `mg memory conflicts` finds; without it kg_add would end the first value
  for (const [subject, predicate, object, from, to] of FACTS) ck.kgAdd({ subject, predicate, object, valid_from: from, multi: true, ...(to ? { valid_to: to } : {}) });
  for (const text of RECENT) ck.capture(text, { source: 'sample' });
  const written = files(target).filter((f) => f !== MARKER);
  fs.writeFileSync(path.join(target, MARKER), `${JSON.stringify({ about: 'a made-up vault from `mg memory sample`; safe to delete', files: written }, null, 2)}\n`);
  return { into: target, vault, importFolder: path.join(target, 'to-import'), notes: written.filter((f) => f.startsWith('notes/') && f.endsWith('.md')).length };
}

// ---------------------------------------------------------------- use and drop: one entry in vaults.yaml, added and removed as text

const BEGIN = '# mg-sample-begin';
const END = '# mg-sample-end';

function entryText(vault, indent) {
  const pad = ' '.repeat(indent);
  return `${pad}- name: ${SAMPLE_NAME}\n${pad}  path: ${JSON.stringify(vault)}\n${pad}  mode: read-write\n`;
}

/** Makes the sample one of the person's vaults. With no vaults file it becomes the only vault; with one, one entry is appended as text, so every byte and comment of the file stays. */
export function useSample({ into, file = configFile() }) {
  const vault = path.join(path.resolve(into), 'notes');
  if (!fs.existsSync(path.join(path.resolve(into), MARKER)) || !fs.existsSync(vault)) throw new Error(`${into} is not a sample vault: run mg memory sample first`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `vaults:\n${BEGIN}\n${entryText(vault, 2)}${END}\n`, { flag: 'wx' });
    return { changed: true, created: true, file, vault };
  }
  const before = fs.readFileSync(file, 'utf8');
  if (before.includes(BEGIN)) return { changed: false, file, vault };
  const doc = YAML.parse(before) ?? {};
  if (!Array.isArray(doc.vaults)) throw new Error(`${file}: no "vaults" list to add to`);
  if (doc.vaults.some((v) => v?.name === SAMPLE_NAME)) throw new Error(`${file} already has a vault named "${SAMPLE_NAME}" that this command did not add; nothing was changed`);
  const indent = /^(\s*)- name:/m.exec(before)?.[1].length ?? 2;
  const lead = before.endsWith('\n') ? '' : '\n';
  const after = `${before}${lead}${' '.repeat(indent)}${BEGIN}${lead ? ' nl' : ''}\n${entryText(vault, indent)}${' '.repeat(indent)}${END}\n`;
  let parsed;
  try {
    parsed = YAML.parse(after);
  } catch {
    throw new Error(`${file}: the vaults list is not the last thing in the file, so a vault cannot be added at the end as text; add the sample by hand (nothing was changed)`);
  }
  const same = JSON.stringify({ ...parsed, vaults: undefined }) === JSON.stringify({ ...doc, vaults: undefined });
  if (!same || parsed.vaults?.length !== doc.vaults.length + 1) throw new Error(`${file}: the vaults list is not the last thing in the file, so a vault cannot be added at the end as text; add the sample by hand (nothing was changed)`);
  fs.writeFileSync(file, after);
  return { changed: true, created: false, file, vault };
}

/** Removes exactly what useSample added; the file returns to its bytes from before. */
export function dropSample({ file = configFile() }) {
  if (!fs.existsSync(file)) return { changed: false, file };
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.trim().startsWith(BEGIN));
  const stop = lines.findIndex((l) => l.trim() === END);
  if (start < 0 || stop < start) return { changed: false, file };
  const noNewlineBefore = lines[start].includes(' nl');
  const kept = [...lines.slice(0, start), ...lines.slice(stop + 1)].join('\n');
  const result = noNewlineBefore ? kept.replace(/\n$/, '') : kept;
  if (result.replace(/\s+/g, '') === 'vaults:') {
    fs.rmSync(file);
    return { changed: true, removedFile: true, file };
  }
  fs.writeFileSync(file, result);
  return { changed: true, file };
}

export function sampleState({ into, file = configFile() }) {
  const marked = fs.existsSync(path.join(path.resolve(into), MARKER));
  const used = fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(BEGIN);
  return { into: path.resolve(into), exists: marked, used, file };
}

# Plan: cải thiện tutorial thực hành

Trạng thái: **chờ duyệt**. Nền: `main` tại `e3148e0`.
Người code đọc thêm: `AGENTS.md`, `.claude/rules/frontend-ui.md`, `docs/architecture-and-data.md` (mục Practice Mode).

## 1. Mục tiêu

1. Dạy đủ chức năng cơ bản của 5 phòng và Cmd+K, trong khoảng 5 phút (12 thao tác ngắn, hiện có 7 bước).
2. Không bao giờ tự nhảy phòng. Mỗi lần đổi phòng có một **bước chuyển phòng**: đang ở đâu, sắp đi đâu, phòng đó để làm gì, hệ thống đang làm gì.
3. Không có bước nào kẹt, kể cả khi target biến mất, người dùng tự đi chỗ khác, xoá dữ liệu mẫu, hoặc tải lại trang.
4. Dữ liệu thực hành không lọt ra Firestore, kể cả ở đúng lúc vào và lúc thoát.

Ngoài phạm vi: `server/`, MCP, thiết kế lại các phòng, tutorial tiếng Anh, tối ưu cả app cho điện thoại.

## 2. Hiện trạng

### 2.1 Chức năng so với tutorial

| Phòng | Chức năng chính | Hiện dạy | Sau plan |
| :-- | :-- | :-- | :-- |
| Overview | Số liệu chung, mở lại việc gần nhất, vào nhanh các phòng | Không | Giới thiệu ở thẻ kết thúc (phòng này bị ẩn trong practice mode) |
| Canvas | Tạo khối UML, nối quan hệ, gắn lớp Java | Có | Giữ, chỉ rõ chỗ đặt và hai đầu dây |
| Canvas | Hoàn tác / làm lại, xuất SVG/PNG, menu đổi phòng | Không | Bước 4 và bước chuyển phòng đầu tiên |
| Canvas | Sticky, text, LaTeX, vẽ tay, ảnh, frame, sequence/state/activity, Explorer, chế độ tập trung | Không | Không dạy riêng. Thẻ kết thúc nhắc phím `?` |
| Architecture | Sửa method, đồng bộ với canvas | Có | Giữ, tách thành hai bước |
| Architecture | Canvas liên kết | Không | Bước 6: bấm link để xem sơ đồ đã đổi |
| Architecture | Cây package, Layer Map, Design Notes | Không | Nhắc trong bước chuyển phòng |
| Game Design | Trạng thái quyết định; canvas nhúng, lớp liên kết | **Không có gì** | Bước 7 |
| Work | Đổi trạng thái việc | Có | Giữ |
| Work | Xem theo người, xem phụ thuộc | Không | Bước 9 |
| Notebook | Tạo trang | Có | Giữ |
| Notebook | Viết Markdown, `[[liên kết]]`, LaTeX, máy tính Alt+M | Chỉ nhắc chữ | Bước 11 viết thật, nhắc Alt+M |
| Toàn app | Cmd+K | Không | Bước 12 |
| Toàn app | Cài đặt, mời thành viên, sao lưu, Trash | Không | Thẻ kết thúc (bị ẩn trong practice mode) |

### 2.2 Lỗi đã thấy trong code

| # | Lỗi | Nguồn |
| :-- | :-- | :-- |
| B1 | Bỏ qua bước tạo khối thì bước nối và bước gắn lớp không làm được, vì chỉ có một khối và khối đó đã gắn sẵn | `GameTutorialOverlay.tsx`, `stepDone` |
| B2 | Effect chuyển phòng chỉ chạy khi `step` đổi. Người dùng tự sang phòng khác thì thẻ vẫn nói về phòng cũ, không có đường về | cùng file, effect `[step]` |
| B3 | Effect đo target phụ thuộc `domPulse`, nên gọi lại `scrollIntoView` mỗi 180ms và giật ngược khi người dùng cuộn | cùng file |
| B4 | Điều kiện xong là tuyệt đối (`rev > 1`, `status !== 'planned'`), nên có thể xong sẵn từ trước, hoặc đang xong lại thành chưa xong khi undo | cùng file |
| B5 | Đọc class `bg-blue-600` để đoán công cụ đang bật | cùng file |
| B6 | Chiều cao thẻ bị gán cứng 148px, thẻ dài có thể tràn | `cardStyle` |
| B7 | Thoát practice gọi `stopTutorialSandbox()` ngay. `CanvasWorkspace` khi unmount gọi `flushNudge()`, lúc đó sandbox đã tắt nên lệnh ghi đi thẳng tới Firestore. Nút Undo trên toast cũ cũng vậy | `App.tsx` `handleExitPractice`; `CanvasWorkspace.tsx` cleanup của `flushNudge`; `workspaceService.ts` |
| B8 | Vào practice không flush bản nháp thật, nên chữ vừa gõ có thể mất hoặc rơi vào sandbox | `App.tsx` `handleStartPractice` |
| B9 | "Làm lại" giữ nguyên canvas id nên undo stack, lựa chọn và công cụ cũ còn nguyên | `CanvasWorkspace.tsx` effect `[effectiveCanvasId]` |
| B10 | Viewport của canvas mẫu được lưu trong `localStorage`, lần sau DiceRoller có thể nằm ngoài màn hình | `heckmeck-vp-tut_cvs_main` |
| B11 | Trong practice mode, Inspector (`top-14`) đè lên thanh Undo/Export (`top-12`) | `CanvasInspector.tsx` |
| B12 | Toast (góc phải dưới, `z-95`) đè lên thẻ hướng dẫn cũng ở góc phải dưới | `StudioFeedback.tsx` |
| B13 | Đăng xuất từ tab khác không dừng sandbox | `App.tsx`, `onAuthStateChanged` |

## 3. Cấu trúc bước

Có bốn loại bước (`kind`):

| `kind` | Dùng khi | Giao diện |
| :-- | :-- | :-- |
| `intro` | Mở đầu, kết thúc | Thẻ giữa màn hình |
| `action` | Người dùng phải làm thao tác | Spotlight + thẻ nhỏ cạnh target |
| `look` | Chỉ giới thiệu vị trí | Như `action`, nút "Tiếp theo" bật ngay |
| `transition` | Đổi phòng | Thẻ chuyển phòng (mục 4) |

Chương: `canvas`, `architecture`, `game-design`, `work`, `notebook`, `tips`.
Chỉ `action` và `look` được đếm: "Bước 5/12 · Java Architecture". Bước chuyển phòng ghi "Chuyển phòng", không có số.

Luồng:

```
welcome
 → canvas-create → canvas-connect → canvas-link → canvas-tools
 → [to-architecture] → arch-edit → arch-sync
 → [to-game-design] → gdd-status
 → [to-work] → work-status → work-views
 → [to-notebook] → note-create → note-write
 → palette → finish
```

### 3.1 Quy tắc chung cho mọi bước

- **Baseline**: lúc vào bước, chạy `prepareTutorialStep(stepId)` rồi chụp `baseline`. Điều kiện xong so với baseline, không so tuyệt đối (sửa B4). Phải chụp bằng `{ ...getTutorialSandboxState()! }`, vì store gán field trực tiếp lên object hiện tại trước khi copy; giữ nguyên tham chiếu thì baseline sẽ đổi theo.
- **Chốt**: đã xong thì thêm vào `completedSteps: Set<StepId>` và không quay về chưa xong, kể cả khi undo.
- Xong bước thì thẻ đổi sang lời xác nhận, người dùng bấm "Tiếp theo". Không tự sang bước.
- Mọi bước có: "Quay lại" (trừ `welcome`), "Bỏ qua" khi chưa xong, "Tiếp theo" khi đã xong.
- Quay lại một bước đã xong: hiện trạng thái đã xong, vẫn chụp baseline mới nhưng không gỡ chốt.
- "Quay lại" bỏ qua bước `transition` và tới thẳng bước trước đó. Nếu khác phòng, nhãn nút là "Quay lại Design Canvas" (tên phòng tương ứng), để người dùng biết trước là sẽ đổi phòng.

### 3.2 Nội dung từng bước

Ký hiệu target là giá trị `data-tour`. **(mới)** là hook phải thêm. Nhiều cue trong một bước thì lấy cue đầu tiên có điều kiện đúng, từ trên xuống.

#### `welcome` (intro, phòng canvas)
- Tiêu đề: `Thực hành trong khoảng 5 phút`
- Nội dung: `Bạn sẽ đi qua 5 phòng bằng một dự án mẫu. Mọi thứ ở đây chỉ nằm tạm trên máy bạn, dự án thật của nhóm không thay đổi.`
- Màn hình hẹp hơn 768px thì thêm: `Studio dễ dùng nhất trên màn hình rộng. Trên màn hình nhỏ, vài bảng có thể che nhau.`
- Nút chính: `Bắt đầu`.
- Nếu có tiến độ cũ: nút chính `Tiếp tục: <tên phòng>` (tới bước `transition` của chương đó; chương `canvas` thì tới `canvas-create`; chương `tips` thì tới `palette`), nút phụ `Bắt đầu từ đầu` (xoá tiến độ).

#### 1. `canvas-create` (action, canvas)
Chuẩn bị: có khối `tut_el_diceroller`. Xong khi: canvas mẫu có phần tử `kind` bắt đầu bằng `uml-` với id không có trong baseline.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | khối vừa tạo, `[data-tour-element="<id>"]` (mới) | `Đã tạo khối UML` | `Kéo để di chuyển, nhấp đúp để sửa trực tiếp trên khối.` |
| Menu UML mở | `canvas-uml-class-item` | `Chọn UML Class` | `Nhấn vào đây để lấy công cụ đặt lớp mới. Phím tắt là C.` |
| `data-canvas-tool` bắt đầu bằng `uml-` | vùng trống cạnh DiceRoller (mục 5.3) | `Đặt khối vào đây` | `Nhấn vào vùng trống này để tạo lớp mới.` |
| Còn lại | `canvas-uml-btn` | `Tạo khối UML` | `Nút này mở danh sách Class, Interface và Enum. Nhấn để bắt đầu.` |

#### 2. `canvas-connect` (action, canvas)
Chuẩn bị: có ít nhất hai khối `uml-*`; thiếu thì thêm khối mẫu `tut_el_new_class` (tiêu đề `NewClass`, chưa gắn, đặt ở bên phải DiceRoller). Xong khi: có cạnh với id không có trong baseline.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | không, thẻ neo góc | `Đã nối hai khối` | `Dùng thanh nổi trên dây nối để đổi loại quan hệ. Giữ Shift khi thả nếu muốn nối liên tiếp.` |
| Công cụ là `connect` | DiceRoller, vòng phụ ở khối thứ hai | `Kéo từ khối này sang khối kia` | `Nhấn giữ trên DiceRoller, kéo sang khối còn lại rồi thả. Mũi tên tự bắt vào cạnh gần nhất.` |
| Còn lại | `canvas-connect-btn` | `Vẽ quan hệ UML` | `Nút này bật chế độ nối khối. Phím tắt là L.` |

#### 3. `canvas-link` (action, canvas)
Chuẩn bị: có ít nhất một khối `uml-*` chưa gắn; thiếu thì thêm khối mẫu như bước 2. Xong khi: có phần tử mang `archEntityId` khác rỗng và khác giá trị của chính nó trong baseline (phần tử mới đã gắn cũng tính, ví dụ kéo lớp từ Explorer vào).

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | khối vừa gắn | `Đã gắn với lớp Java` | `Từ giờ tên, field và method của khối này lấy từ Java Architecture.` |
| Có `inspector-arch-select` | `inspector-arch-select` | `Gắn với lớp Java` | `Chọn TurnEngine trong danh sách này.` |
| Có `element-inspect-btn` | `element-inspect-btn` | `Mở bảng thuộc tính` | `Nút này mở bảng bên phải để chỉnh chi tiết và gắn lớp Java.` |
| Công cụ khác `select` | `canvas-select-btn` | `Quay về con trỏ chọn` | `Nhấn vào đây hoặc phím V để chọn được khối.` |
| Còn lại | khối `uml-*` chưa gắn đầu tiên | `Chọn khối vừa tạo` | `Nhấn vào khối này để hiện các nút phía trên nó.` |

#### 4. `canvas-tools` (look, canvas)
- Target: `canvas-utility-bar` **(mới, thanh góc phải trên của canvas)**.
- Tiêu đề: `Hoàn tác và xuất hình`
- Nội dung: `Hai mũi tên để hoàn tác và làm lại. Export lưu sơ đồ thành SVG hoặc PNG để đưa vào báo cáo.`

#### 5. `arch-edit` (action, architecture)
Chuẩn bị: hàm thuần `resolveArchFocus(sandbox)` trả `TUTORIAL_ARCH_TURN_ID` nếu lớp này chưa archive và đã gắn trên canvas mẫu, ngược lại trả `TUTORIAL_ARCH_DICE_ID`. `prepareTutorialStep` đảm bảo lớp đó còn tồn tại, chưa archive, và có khối gắn với nó trên canvas mẫu. Bước này mở sẵn lớp đó.
Xong khi: lớp đó khác baseline ở `methods`, `fields` hoặc `name`.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | `arch-methods-input` | `Đã lưu thay đổi` | `Khối UML gắn với lớp này cũng đổi theo. Bước sau mình mở sơ đồ để xem.` |
| Còn lại | `arch-methods-input` | `Thêm một method` | `Thêm dòng + resetTurn(): void rồi nhấn ra ngoài ô để lưu.` |

#### 6. `arch-sync` (action, bắt đầu ở architecture, kết thúc ở canvas)
`rooms: ['architecture', 'canvas']`. Xong khi: người dùng đang ở canvas mẫu.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Ở canvas mẫu | khối gắn với lớp vừa sửa | `Sơ đồ đã tự cập nhật` | `Method bạn vừa thêm đã nằm trong khối này. Chỉ cần sửa một nơi.` |
| Ở architecture | `arch-linked-canvas` **(mới, nút canvas liên kết đầu tiên)** | `Mở sơ đồ liên kết` | `Phần này liệt kê các sơ đồ đang dùng lớp. Nhấn vào tên để mở.` |

Ở đây phòng đổi do người dùng bấm link thật, nên không cần bước `transition`.
Khi bước `arch-edit` chỉ bị bỏ qua, cue "Ở canvas mẫu" dùng nội dung: `Khối này luôn lấy field và method từ Java Architecture. Chỉ cần sửa một nơi.`

#### 7. `gdd-status` (action, game-design)
Chuẩn bị: doc `tut_gdd_rules` tồn tại, chưa archive; mở sẵn doc này. Xong khi: `decisionStatus` của một doc bất kỳ khác baseline.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | `gdd-status-group` | `Đã ghi lại quyết định` | `Chấm màu ở danh sách bên trái cũng đổi theo. Cuộn xuống dưới có sơ đồ nhúng và các lớp Java liên quan.` |
| Còn lại | `gdd-status-group` **(mới, bọc 3 nút trạng thái)** | `Chốt một quyết định` | `Luật này đang chờ xem lại. Chọn Confirmed Decision khi cả nhóm đã thống nhất.` |

#### 8. `work-status` (action, work)
Chuẩn bị: việc `tut_work_mine` tồn tại, chưa archive, thuộc về người dùng. Xong khi: `status` của một việc bất kỳ khác baseline (kéo thả hoặc bấm nút tròn cũng tính).

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | không, thẻ neo góc | `Đã cập nhật tiến độ` | `Thẻ việc sang cột mới. Bạn cũng có thể kéo thả thẻ giữa các cột.` |
| Có `work-status-select` | `work-status-select` | `Đổi trạng thái` | `Chọn In Progress hoặc Done.` |
| Còn lại | `work-task-mine` | `Việc của bạn` | `Nhấn vào thẻ này để mở chi tiết.` |

#### 9. `work-views` (action, work)
Xong khi: trong `work-view-switch`, tab đang `aria-selected="true"` khác tab Board.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | `work-view-switch` | `Đổi cách xem` | `By Teammate xem việc của từng người. Dependencies cho biết việc nào đang chờ việc khác.` |
| Còn lại | `work-view-switch` **(mới, bọc `StudioSegmentedControl`)** | `Xem việc nào đang chờ` | `Chọn Dependencies. Việc của Minh đang chờ việc của bạn.` |

#### 10. `note-create` (action, notebook)
Xong khi: có trang với id không có trong baseline.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | không, thẻ neo góc | `Đã tạo trang` | `Trang mới mở sẵn ở chế độ Split: bên trái viết, bên phải xem trước.` |
| Có `notebook-create-form` | `notebook-create-form` | `Đặt tên trang` | `Nhập tiêu đề bất kỳ rồi nhấn Add.` |
| Còn lại | `notebook-add-btn` | `Tạo trang mới` | `Nhấn dấu + để thêm ghi chú hoặc quyết định thiết kế.` |

#### 11. `note-write` (action, notebook)
Chuẩn bị: có ít nhất một trang chưa archive; thiếu thì khôi phục `tut_note_1`. Xong khi: có trang mà `content.trim()` khác rỗng và khác baseline.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | `notebook-mode-switch` | `Ghi chú tự lưu` | `Chuyển sang Read để xem bản đọc. Cần tính xác suất thì mở Math Calculator bằng Alt+M.` |
| Không thấy ô soạn thảo | `notebook-mode-switch` **(mới, bọc mode switch ở header)** | `Bật chế độ viết` | `Chọn Split để vừa viết vừa xem trước.` |
| Còn lại | `markdown-textarea` **(mới, trên textarea của `StudioMarkdownEditor`)** | `Viết thử một dòng` | `Ví dụ: Xem [[TurnEngine]], xác suất $1/6$. Dấu [[ ]] tạo liên kết, $ $ tạo công thức.` |

`note-write` phải giới hạn selector trong phòng Notebook, vì `StudioMarkdownEditor` dùng chung.

#### 12. `palette` (action, mọi phòng trừ canvas; phòng mặc định notebook)
Xong khi: Cmd+K đã mở rồi đóng (prop `commandOpen`), dù chọn kết quả hay nhấn Esc.

| Điều kiện | Target | Tiêu đề | Nội dung |
| :-- | :-- | :-- | :-- |
| Xong | không, thẻ neo góc | `Tìm nhanh mọi thứ` | `Cmd+K mở được sơ đồ, lớp Java, việc, luật chơi và ghi chú từ bất kỳ phòng nào.` |
| `commandOpen` | không | `Gõ TurnEngine` | `Chọn một kết quả rồi nhấn Enter để mở.` |
| Còn lại | `rail-search-btn` **(mới)** | `Tìm nhanh` | `Nhấn vào đây hoặc dùng Cmd+K.` |

- Tên phím lấy từ `formatShortcut('Mod+K')`, để Windows hiện Ctrl.
- Khi palette mở: thẻ lên `z-[97]`, neo giữa dưới, **không có nút**, không nhận focus.
- Chọn kết quả có thể đưa người dùng sang canvas. Đã xong thì không báo lạc phòng.

#### `finish` (intro)
- Tiêu đề: `Bạn đã nắm các thao tác chính`
- Nội dung: `Trong dự án thật còn có hai chỗ nên biết:` rồi danh sách ngắn:
  - `Overview: tình hình chung và nút mở lại việc gần nhất.`
  - `Workspace Settings: mời thành viên, sao lưu và khôi phục mục đã xoá.`
  - `Nhấn ? ở bất kỳ phòng nào để xem mọi phím tắt.`
- Nếu có bước bị bỏ qua: thêm dòng `Bạn đã bỏ qua N bước. Có thể quay lại bất cứ lúc nào.`
- Nút chính: `Vào dự án thật` (`onComplete`). Nút phụ: `Tự do thử thêm`.

## 4. Bước chuyển phòng (`transition`)

### 4.1 Bố cục

Thẻ giữa màn hình, rộng tối đa 420px, nền kính và viền hairline như thẻ hiện tại, không lồng hộp trong hộp:

```
Chuyển phòng
[icon] Design Canvas   →   [icon] Java Architecture

Phòng này là bản thiết kế code của nhóm: package, class, field và method.
Tiếp theo: bạn sẽ thêm một method rồi xem sơ đồ tự đổi theo.

[Quay lại]                 [Bỏ qua phòng này]  [Đến Java Architecture]
```

Cùng lúc có **vòng sáng chỉ đúng lối vào thật** của phòng đó, để người dùng nhớ đường cho lần sau:

| Đang ở | Vòng sáng ở |
| :-- | :-- |
| Canvas, menu đóng | `canvas-menu-btn` |
| Canvas, menu mở | `canvas-menu-room-<roomId>` **(mới)** |
| Phòng khác | `rail-room-<roomId>` **(mới)** |

Dòng nhỏ dưới nội dung: `Lần sau: nhấn biểu tượng đang sáng, hoặc <phím tắt>.` (`Alt+2`… qua `formatShortcut`).
Người dùng có thể bấm nút trên thẻ, bấm lối vào thật hoặc dùng phím tắt; ba cách cho cùng kết quả. Lớp tối phải `pointer-events-none`.

### 4.2 Nội dung

| Id | Đi tới | Phòng này để làm gì | Tiếp theo |
| :-- | :-- | :-- | :-- |
| `to-architecture` | Java Architecture | `Đây là bản thiết kế code của nhóm: package, class, field và method.` | `Bạn sẽ thêm một method rồi xem sơ đồ tự đổi theo. Lớp <TurnEngine hoặc DiceRoller> sẽ được mở sẵn.` |
| `to-game-design` | Game Design | `Nơi ghi luật chơi và những điều cả nhóm đã chốt.` | `Bạn sẽ chốt luật tung xúc xắc. Luật này có nhúng chính sơ đồ bạn vừa vẽ.` |
| `to-work` | Work Division | `Nơi chia việc và theo dõi tiến độ của ba người.` | `Bạn sẽ cập nhật một việc của mình và xem việc nào đang phải chờ.` |
| `to-notebook` | Notebook | `Nơi ghi chú kỹ thuật, công thức và lý do của mỗi lựa chọn.` | `Bạn sẽ tạo một trang và viết thử vài dòng.` |

### 4.3 Trạng thái

```
idle → moving → arrived → (bước sau)
          └→ failed → moving (Thử lại)
```

| Trạng thái | Hiển thị | Việc thật đang chạy |
| :-- | :-- | :-- |
| `idle` | Nội dung như trên | Tải trước bundle của phòng đích |
| `moving` | Nút khoá, có spinner, dòng trạng thái `Đang lưu phần bạn vừa sửa…` rồi `Đang mở <phòng>…` | `flushDirtyDrafts()`, `prepareTutorialStep`, chờ bundle, đổi phòng, chờ target đầu tiên xuất hiện |
| `arrived` | Dấu tích, `Đã tới <phòng>` trong 600ms, rồi tự vào bước sau | — |
| `failed` | `Chưa mở được <phòng>. Kiểm tra mạng rồi thử lại.` Nút `Thử lại`, `Bỏ qua phòng này` | Bundle lỗi hoặc quá 8 giây |

- Mỗi dòng trạng thái giữ tối thiểu 350ms để đọc kịp. Không giả lập tiến trình khác.
- Bundle phải tải xong **trước** khi đổi `activeRoom`, vì `React.lazy` lỗi sẽ đẩy cả app vào `ErrorBoundary`.
- Người dùng tự tới phòng đích trong lúc `idle`: chuyển thẳng sang `moving`, chạy `prepareTutorialStep`, chọn đúng mục, rồi `arrived`.
- Người dùng tự tới phòng khác trong lúc `idle`: thẻ vẫn mở, tên phòng xuất phát và vòng sáng đổi theo phòng hiện tại.
- Mọi timer và promise cũ phải bị huỷ khi đổi bước, reset, thoát hoặc unmount (dùng một `runId` tăng dần).
- `Bỏ qua phòng này` tới bước `transition` của chương sau; từ `to-notebook` thì tới `palette` (khi chưa rời canvas, xem E19).

## 5. Cơ chế spotlight

### 5.1 File và kiểu

`src/components/tutorial/tutorialSteps.ts` là dữ liệu và hàm thuần, không import React, không đụng DOM:

```ts
export type TutorialChapter = 'canvas' | 'architecture' | 'game-design' | 'work' | 'notebook' | 'tips';
export type TutorialStepKind = 'intro' | 'action' | 'look' | 'transition';

export interface TutorialProbe {           // đọc DOM, do hook cung cấp
  has(selector: string): boolean;
  attr(selector: string, name: string): string | null;
}
export interface TutorialContext {
  sandbox: TutorialSandboxState;
  baseline: TutorialSandboxState;
  activeRoom: StudioRoom;
  activeCanvasId: string | null;
  commandOpen: boolean;
  paletteWasOpened: boolean;
  completed: ReadonlySet<TutorialStepId>;
  probe: TutorialProbe;
}
export interface TutorialCue {
  key: string;                             // đổi key = cue mới
  title: string;
  body: string;
  target?: string;                         // selector CSS
  secondaryTarget?: string;                // vòng phụ, không cắt lớp tối
  regionBeside?: string;                   // đặt khối, xem 5.3
  dim: boolean;
}
export interface TutorialStep {
  id: TutorialStepId;
  kind: TutorialStepKind;
  chapter: TutorialChapter;
  room: StudioRoom;                        // phòng mặc định
  rooms?: StudioRoom[];                    // các phòng hợp lệ, mặc định [room]
  isDone?(ctx: TutorialContext): boolean;
  cue?(ctx: TutorialContext, done: boolean): TutorialCue;
  transition?: { purpose: string; next(ctx: TutorialContext): string; readySelector: string };
}
```

`readySelector`: architecture `arch-methods-input`, game-design `gdd-status-group`, work `work-view-switch`, notebook `notebook-add-btn`, canvas `canvas-stage`.

`src/components/tutorial/useTutorialTarget.ts`: hook đo target. `src/components/tutorial/TutorialTransitionCard.tsx`: thẻ chuyển phòng. `GameTutorialOverlay.tsx` chỉ còn điều phối và vẽ.

### 5.2 Đo target

- Một vòng lặp duy nhất (interval 150ms, cộng với `resize` và `scroll` qua `requestAnimationFrame`) vừa tính cue vừa đo rect. Chỉ `setState` khi cue hoặc rect thật sự đổi. Bỏ hai interval hiện tại.
- Target có một trong các trạng thái sau:

| Trạng thái | Cách nhận biết | Hiển thị |
| :-- | :-- | :-- |
| `ok` | Thấy, có kích thước, không bị che | Spotlight + thẻ cạnh target |
| `waiting` | Chưa thấy, dưới 1,5 giây | Thẻ neo góc, không có lớp tối |
| `missing` | Chưa thấy sau 1,5 giây | Cue cứu hộ (5.4) |
| `offscreen` | Có, nhưng nằm ngoài khung nhìn | Thẻ neo góc + nút `Cuộn tới đó` |
| `covered` | `elementFromPoint` tại tâm target không thuộc target, hai lần đo liên tiếp | Thẻ neo góc, thêm câu `Mục này đang bị che. Đóng bảng đang mở (Esc) để thấy nó.` |

- Khi kiểm tra `covered`, bỏ qua phần tử nằm trong overlay của tutorial, và coi menu `StudioSelect` mở từ target (`role="listbox"`) là hợp lệ. Modal `z-90` trở lên đang mở thì ẩn lớp tối.
- Cuộn tự động **một lần** cho mỗi `cue.key` (sửa B3). Sau đó chỉ cuộn khi người dùng bấm `Cuộn tới đó`.
- Khối trên canvas không cuộn được. Nếu `offscreen` và target là `data-tour-element`, nút đổi thành `Đưa sơ đồ về giữa`, gọi hành động cứu hộ.

### 5.3 Vùng đặt khối

`regionBeside` trỏ tới DiceRoller. Rect = cùng kích thước khối, dịch sang phải `width + 48px` (theo rect trên màn hình, đã gồm zoom). Nếu tràn mép phải hoặc chạm Inspector thì thử phía dưới. Nếu vẫn không đủ chỗ thì không vẽ vùng, đổi nội dung thành `Nhấn vào một vùng trống trên bảng vẽ để tạo lớp mới.`

### 5.4 Cứu hộ

Nút `Đưa tôi tới đúng chỗ` gọi `onGoTo(target, { remount: true })`:

1. Flush nháp, chạy lại `prepareTutorialStep(stepId)`.
2. Tăng `practiceViewKey` trong `App.tsx`. Phòng được mount lại nên mọi trạng thái tạm (sidebar đóng, bộ lọc, Layer Map, chế độ tập trung, drawer, công cụ) về mặc định.
3. Mở đúng phòng và đúng mục của bước. Xoá viewport đã lưu của canvas mẫu.

Đây là cách khôi phục duy nhất, không viết xử lý riêng cho từng phòng.

### 5.5 Thẻ

- Đo chiều cao thật bằng `ResizeObserver` (sửa B6). Thứ tự ưu tiên vị trí: dưới, trên, phải, trái; không chỗ nào đủ thì neo góc đối diện target. Thẻ không được đè target.
- Thẻ neo góc: phải 20px, dưới 76px. Trong practice mode, `setToastOffsetBottom` đặt 264px để toast nằm trên thẻ (sửa B12).
- Dưới 640px: thẻ rộng `100vw - 24px`, neo dưới; target ở nửa dưới màn hình thì thẻ neo trên, ngay dưới thanh practice. Thanh trên cùng phải đủ chỗ ở 360px: ẩn chữ phụ, giữ ba nút.
- Thẻ tối đa cao `calc(100dvh - 60px)`, nội dung tự cuộn.

### 5.6 Bàn phím, trình đọc màn hình, giảm chuyển động

- Thẻ `action`/`look`: `role="region"`, tiêu đề và nội dung trong `aria-live="polite"`. Không cướp focus, vì người dùng đang gõ hoặc kéo.
- Thẻ `intro`/`transition`: `role="dialog"`, `aria-labelledby`, focus vào nút chính khi mở. Không khoá focus, vì lối vào thật vẫn phải bấm được.
- Esc chỉ thu gọn thẻ khi focus đang nằm trong thẻ. Không thêm listener Esc toàn cục, vì các phòng đã dùng Esc.
- Vòng sáng không chỉ dựa vào màu: tiêu đề thẻ luôn gọi tên mục cần bấm.
- Mọi transition có `motion-reduce:transition-none`; cuộn dùng `behavior: 'auto'` khi `prefers-reduced-motion`. Spinner đứng yên, chữ trạng thái vẫn đổi.

## 6. Edge case

| # | Tình huống | Xử lý |
| :-- | :-- | :-- |
| E1 | Target không có (sidebar đóng, bị lọc, đang ở Layer Map, chế độ tập trung) | `waiting` → `missing` → nút cứu hộ |
| E2 | Target bị che | Trạng thái `covered` |
| E3 | Target ngoài khung nhìn | Cuộn một lần, sau đó có nút |
| E4 | Đổi kích thước cửa sổ, zoom trình duyệt, kéo rộng sidebar | Vòng đo cập nhật rect; thẻ tính lại vị trí |
| E5 | Người dùng tự đổi phòng, Alt+số, Back/Forward trong bước `action`/`look` chưa xong | Không kéo về. Thẻ đổi thành `Bạn đang ở <phòng>` / `Bước này nằm ở <phòng đúng>.` Nút chính `Quay lại <phòng đúng>`, nút phụ `Tự do thử` |
| E6 | Đang đúng phòng canvas nhưng mở canvas khác | Coi như E5, tên đích là canvas mẫu |
| E7 | Bước đã xong rồi người dùng đi nơi khác | Không báo lạc. Vẫn hiện "Tiếp theo" |
| E8 | Bỏ qua bước tạo khối, bước nối hoặc bước gắn | `prepareTutorialStep` của bước sau bù dữ liệu mẫu |
| E9 | Xoá hoặc archive dữ liệu mẫu giữa bước | Thành `missing`; cứu hộ chạy lại `prepareTutorialStep` để khôi phục |
| E10 | Undo sau khi bước đã xong | Vẫn giữ chốt |
| E11 | Bấm nhanh "Tiếp theo"/"Bỏ qua", hoặc đổi bước khi đang `moving` | Mỗi lần chuyển có `runId`; kết quả cũ bị bỏ |
| E12 | Thoát giữa chừng | Lưu chương đang dở, toast `Đã nhớ chỗ bạn dừng ở <phòng>.`, trở về đúng phòng thật trước đó |
| E13 | Tải lại trang giữa chừng | Sandbox trong bộ nhớ mất là chấp nhận được. Mở lại thấy dự án thật, kèm toast `Phiên thực hành đã dừng khi tải lại trang.` và nút `Tiếp tục`. Bấm vào thì mở `welcome` với tiến độ đã lưu. Không tự bật lại |
| E14 | Làm lại | Hỏi xác nhận bằng `confirm` của `useStudioFeedback` khi đã xong ít nhất một bước. Sandbox mới, phòng mount lại, undo stack trống (sửa B9), về `canvas-create` |
| E15 | Thoát, vào, hoặc đăng xuất khi còn nháp hoặc nudge chưa ghi | Mục 7 |
| E16 | Mất mạng khi đổi phòng | `failed`, app không sập |
| E17 | `localStorage`/`sessionStorage` bị chặn | Bọc `try/catch`, tutorial vẫn chạy, chỉ không nhớ tiến độ |
| E18 | Đổi Light/Dark giữa bước | Mọi class có cặp; không cần xử lý thêm |
| E19 | Tới `palette` khi đang ở canvas (không có rail) | Target là `canvas-menu-btn`, nội dung `Mở menu này rồi chọn Quick Open, hoặc dùng Cmd+K.` |
| E20 | Cmd+K hoặc bảng phím tắt mở ở bước khác | Nằm trên thẻ, ẩn lớp tối, đóng lại thì bước tiếp tục |
| E21 | Thu gọn bằng X hoặc "Tự do thử" | Như hiện tại. Nút trên thanh hiện `Hiện hướng dẫn (5/12)`. Trong lúc thu gọn vẫn ghi nhận bước hoàn thành, không di chuyển phòng |

## 7. Cô lập dữ liệu khi vào và ra

Trong `App.tsx`:

1. **Vào** (`handleStartPractice`): gọi `void flushDirtyDrafts()` **trước** `startTutorialSandbox`. Không `await`, vì ghi Firestore khi mất mạng không bao giờ resolve; các hàm flush kiểm tra sandbox ngay trong phần đồng bộ nên vẫn đi đúng đường. Trước khi code, xác nhận cả 5 chỗ `registerDirtyDraft` đúng như vậy; chỗ nào không thì sửa để phần ghi bắt đầu đồng bộ.
2. **Ra** (`handleExitPractice`, `handleResetPractice`): xoá toast cũ rồi mới dừng hoặc reset sandbox.
3. Thêm `clearToasts()` vào `StudioFeedback`, gọi khi vào, ra và làm lại.
4. Thêm `sessionId` vào `TutorialSandboxState` (đổi mỗi lần start/reset). `CanvasWorkspace` và khối bọc các phòng khác dùng `key` chứa `practice-<sessionId>-<practiceViewKey>` hoặc `live`, để trạng thái cục bộ không lẫn giữa hai chế độ.
5. Dừng sandbox khi `user` thành `null` hoặc đổi `uid` (sửa B13).

Trong `workspaceService.ts`: export `isPracticeId(id)` từ `tutorialSandboxStore.ts` (`id.startsWith('tut_')`). Mọi hàm update/create/delete đang có nhánh `isTutorialSandboxActive()` và nhận `canvasId` hoặc id thực thể, ngay sau nhánh đó thêm `if (isPracticeId(id)) return;`. Đây là chốt chặn cuối cho ghi trễ (sửa B7). `makeId` của dữ liệu thật không tạo tiền tố `tut_`, kiểm tra lại trước khi dùng.

Trong `tutorialSandboxStore.ts`: khi start/reset, xoá các key `heckmeck-vp-tut_*` trong `localStorage` (sửa B10).

Tiến độ, trong `userSessionPrefs.ts`:

| Key | Nơi lưu | Nội dung |
| :-- | :-- | :-- |
| `heckmeck-tutorial-progress-v1:<uid>` | `localStorage` | Chương đang dở. Ghi khi sang chương mới; xoá khi hoàn tất hoặc chọn bắt đầu từ đầu |
| `heckmeck-tutorial-active-v1:<uid>` | `sessionStorage` | `'1'` khi practice đang chạy. Xoá khi thoát, hoàn tất, đăng xuất. Còn sót lúc mở app nghĩa là trang vừa tải lại |

Giá trị đọc ra phải được kiểm tra với danh sách chương; sai thì coi như không có.

## 8. File cần sửa

| File | Việc |
| :-- | :-- |
| `src/components/tutorial/tutorialSteps.ts` | **Mới.** Bước, nội dung, điều kiện, cue |
| `src/components/tutorial/useTutorialTarget.ts` | **Mới.** Cue hiện hành, đo target, trạng thái target |
| `src/components/tutorial/TutorialTransitionCard.tsx` | **Mới.** Thẻ chuyển phòng |
| `src/components/tutorial/GameTutorialOverlay.tsx` | Viết lại phần điều phối; giữ phong cách thanh trên, lớp tối và thẻ |
| `src/lib/tutorialSandboxStore.ts` | `sessionId`, `prepareTutorialStep`, `resolveArchFocus`, `isPracticeId`, xoá viewport mẫu |
| `src/lib/userSessionPrefs.ts` | Tiến độ và cờ đang thực hành |
| `src/lib/workspaceService.ts` | Chốt chặn `isPracticeId`, không đổi gì khác |
| `src/App.tsx` | Mục 7; `preloadRoomChunk` trả `Promise`; props mới; `key` các phòng; hook `rail-search-btn`, `rail-room-*`, `canvas-menu-room-*`; offset toast |
| `src/components/ui/StudioFeedback.tsx` | `clearToasts()` (nhớ cả giá trị mặc định của context) |
| `src/components/ui/StudioMarkdownEditor.tsx` | Hook `markdown-textarea` |
| `src/components/canvas/CanvasWorkspace.tsx` | Hook `canvas-utility-bar`; truyền `practiceMode` cho Inspector |
| `src/components/canvas/CanvasInspector.tsx` | `practiceMode ? 'top-[92px]' : 'top-14'` (sửa B11) |
| `src/components/canvas/CanvasElementsLayer.tsx` | `data-tour-element={el.id}` trên khối |
| `src/components/architecture/ArchitectureRoom.tsx` | Hook `arch-linked-canvas` ở nút liên kết đầu tiên |
| `src/components/gamedesign/GameDesignRoom.tsx` | Hook `gdd-status-group` |
| `src/components/work/WorkDivisionRoom.tsx` | Hook `work-view-switch` |
| `src/components/notebook/NotebookRoom.tsx` | Hook `notebook-mode-switch` |
| `scripts/verify-mcp-and-studio.ts` | Mở rộng TEST 7 (mục 9.2), không đổi test khác |
| `docs/architecture-and-data.md` | Cập nhật mục Practice Mode và danh sách hook |

Props của overlay sau khi đổi:

```ts
interface GameTutorialOverlayProps {
  sandbox: TutorialSandboxState;
  activeRoom: StudioRoom;
  activeCanvasId: string | null;
  canvasMenuOpen: boolean;
  commandOpen: boolean;
  savedChapter: TutorialChapter | null;
  /** Flush nháp, tải bundle, chọn mục rồi đổi phòng. Reject khi bundle lỗi. */
  onGoTo: (
    target: { room: StudioRoom; archId?: string; gameDocId?: string; workItemId?: string; notebookId?: string },
    opts?: { remount?: boolean; onPhase?: (phase: 'saving' | 'opening') => void }
  ) => Promise<void>;
  onChapterChange: (chapter: TutorialChapter) => void;
  onClearProgress: () => void;
  onResetSandbox: () => void;
  onExit: () => void;
  onComplete: () => void;
}
```

Ràng buộc khi code:

- Giữ nguyên mọi `data-tour` đang có. Không dùng `<select>` gốc. Class màu luôn có cặp Light/Dark.
- Ba file trong `tutorial/` và sandbox store không import Firebase hay `workspaceService`.
- Regex kiểm tra là `/\bAI\b/i`, nên từ tiếng Việt viết liền hai chữ cái a-i (đại từ hỏi người) cũng bị bắt, kể cả trong comment. Dùng "người nào", "thành viên nào".
- Chữ tiếng Việt lấy đúng từ mục 3 và 4. Cần đổi câu thì ghi lại trong báo cáo.
- Không thêm thư viện. Không commit, không push.

## 9. Nghiệm thu

### 9.1 Tiêu chí

- [ ] Đi từ `welcome` tới `finish` chỉ theo hướng dẫn, không kẹt, không có lần đổi phòng nào mà người dùng không bấm.
- [ ] Cả 4 lần chuyển phòng có thẻ chuyển phòng và vòng sáng đúng lối vào. Ba cách vào (nút, lối vào thật, phím tắt) đều đúng.
- [ ] Bỏ qua mọi bước vẫn tới được `finish`; mỗi bước riêng lẻ vẫn làm được khi các bước trước bị bỏ qua.
- [ ] Mọi dòng E1–E21 đúng như bảng.
- [ ] Trong cả phiên thực hành, kể cả lúc vào và thoát: không có lệnh ghi Firestore nào mang id `tut_`, và không có dữ liệu thật nào đổi.
- [ ] Dùng được ở 1440×900, 1024×768 và 375×812; cả Light và Dark.
- [ ] `npm run lint`, `npm run build`, `npm run verify` đều qua.

### 9.2 Kiểm tra tự động (mở rộng TEST 7)

1. Kiểm tra import và từ cấm cho cả 5 file: 4 file trong `tutorial/` và `tutorialSandboxStore.ts`.
2. Import `tutorialSteps.ts`: id không trùng; đúng 12 bước `action`/`look`; đủ 5 phòng; mỗi lần phòng mặc định đổi giữa hai bước liền nhau đều có `transition` ở giữa, trừ `arch-sync`.
3. Mọi `data-tour` mà các bước dùng đều tồn tại trong `src/components` hoặc `src/App.tsx`.
4. Chạy sandbox thật trong bộ nhớ: với mỗi bước, start sandbox mới rồi `prepareTutorialStep(id)`; dữ liệu cần thiết phải có và `isDone` phải là `false`; làm thay đổi tương ứng qua `tutorialSandboxApi`, `isDone` phải thành `true`. Thử thêm trường hợp archive dữ liệu mẫu rồi prepare lại. Bước cần DOM dùng `probe` giả.
5. `isPracticeId` có mặt trong mọi hàm đã liệt kê ở mục 7.

### 9.3 Kiểm tra tay trong app

1. Chạy hết luồng ở 1440×900 Dark, rồi Light.
2. Chạy lại, bỏ qua tất cả.
3. Ở bước 5: bấm sang Work, rồi Back, rồi nút quay lại.
4. Ở bước 10: đóng sidebar Notebook, đợi cue cứu hộ, bấm nút.
5. Ở bước 3: kéo canvas đi xa, bấm `\`, xoá khối mới; mỗi lần dùng nút cứu hộ.
6. Ở bước 1: chọn khối, nhấn phím mũi tên rồi bấm Thoát trong vòng 350ms; xem tab Network.
7. Ở bước 8: tải lại trang, bấm `Tiếp tục`.
8. DevTools offline trước khi sang Notebook lần đầu (xoá cache bundle).
9. Bật giảm chuyển động; đi ba bước đầu chỉ bằng bàn phím ở những chỗ app hỗ trợ.

## 10. Thứ tự code

1. Cô lập dữ liệu (mục 7) và test 9.2.5.
2. `tutorialSteps.ts`, `prepareTutorialStep`, test 9.2.1–9.2.4.
3. Các hook `data-tour` mới và sửa Inspector.
4. `useTutorialTarget`, overlay, thẻ chuyển phòng.
5. Tiến độ, tải lại trang, thẻ mở đầu và kết thúc.
6. Cập nhật docs, chạy `lint`, `build`, `verify`.

import { Editor, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";

type Tool = { name: string; label: string; active?: string; apply(editor: Editor): void };
const tools: Tool[] = [
  { name: "Жирный", label: "B", active: "bold", apply: (e) => { e.chain().focus().toggleBold().run(); } },
  { name: "Курсив", label: "𝑰", active: "italic", apply: (e) => { e.chain().focus().toggleItalic().run(); } },
  { name: "Подчёркивание", label: "U̲", active: "underline", apply: (e) => { e.chain().focus().toggleUnderline().run(); } },
  { name: "Зачёркивание", label: "S̶", active: "strike", apply: (e) => { e.chain().focus().toggleStrike().run(); } },
  { name: "Заголовок", label: "Н", active: "heading", apply: (e) => { e.chain().focus().toggleHeading({ level: 2 }).run(); } },
  { name: "Маркированный список", label: "•", active: "bulletList", apply: (e) => { e.chain().focus().toggleBulletList().run(); } },
  { name: "Нумерованный список", label: "1.", active: "orderedList", apply: (e) => { e.chain().focus().toggleOrderedList().run(); } },
  { name: "Чек-лист", label: "☑", active: "taskList", apply: (e) => { e.chain().focus().toggleTaskList().run(); } },
  { name: "Обычный текст", label: "¶", active: "paragraph", apply: (e) => { e.chain().focus().clearNodes().run(); } },
  { name: "Снять форматирование", label: "Tx", apply: (e) => { e.chain().focus().unsetAllMarks().clearNodes().run(); } },
];

export function projectPlainText(node: JSONContent): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  const joined = (node.content ?? []).map(projectPlainText);
  return joined.join(node.type === "paragraph" || node.type === "heading" ? "" : "\n");
}

export function plainNoteDocument(text: string): JSONContent {
  return { type: "doc", content: text.split("\n").map((line) => ({
    type: "paragraph", ...(line ? { content: [{ type: "text", text: line }] } : {}),
  })) };
}

export function readFormattedNote(raw: unknown, body?: string): JSONContent | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const stored = JSON.parse(raw);
    if (stored.version !== 1 || stored.doc?.type !== "doc" || (body !== undefined && projectPlainText(stored.doc) !== body)) return undefined;
    return stored.doc;
  } catch { return undefined; }
}

export function createNoteEditor(element: HTMLElement, changed: (body: string, richBody: string) => void) {
  const toolbar = document.createElement("div");
  toolbar.className = "note-format-tools";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "Форматирование заметки");
  element.before(toolbar);
  const editor = new Editor({
    element,
    extensions: [StarterKit.configure({
      link: false, code: false, codeBlock: false, blockquote: false, horizontalRule: false, trailingNode: false,
    }), TaskList, TaskItem.configure({ a11y: { checkboxLabel: (node) => "Выполнено: " + (node.textContent || "пустой пункт") } })],
    injectCSS: false,
    editorProps: { attributes: { id: "noteBody", role: "textbox", "aria-label": "Текст заметки", "aria-multiline": "true" } },
    onUpdate: ({ editor: activeEditor }) => {
      const doc = activeEditor.getJSON();
      changed(projectPlainText(doc), JSON.stringify({ version: 1, doc }));
    },
  });
  const controls = tools.map((tool) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = tool.label;
    button.title = tool.name;
    button.setAttribute("aria-label", tool.name);
    button.onmousedown = (event) => event.preventDefault();
    button.onclick = () => {
      editor.view.focus();
      tool.apply(editor);
    };
    toolbar.append(button);
    return { tool, button };
  });
  editor.on("transaction", () => {
    for (const { tool, button } of controls) {
      if (tool.active) button.setAttribute("aria-pressed", String(editor.isActive(tool.active)));
    }
  });
  return editor;
}

export function formattedNotePreview(doc: JSONContent, toggleItem: (node: JSONContent) => void): DocumentFragment {
  const blocks: Record<string, string> = {
    paragraph: "p", heading: "h3", bulletList: "ul", orderedList: "ol", listItem: "li", taskList: "ul", taskItem: "li",
  };
  const marks: Record<string, string> = { bold: "strong", italic: "em", underline: "u", strike: "s" };
  function draw(node: JSONContent): Node {
    if (node.type === "hardBreak") return document.createElement("br");
    if (node.type === "text") {
      let result: Node = document.createTextNode(node.text || "");
      for (const mark of node.marks ?? []) {
        const tag = Object.hasOwn(marks, mark.type) ? marks[mark.type] : undefined;
        if (tag) { const span = document.createElement(tag); span.append(result); result = span; }
      }
      return result;
    }
    const kind = node.type ?? "";
    const result = Object.hasOwn(blocks, kind) ? document.createElement(blocks[kind]) : document.createDocumentFragment();
    const children = (node.content ?? []).map(draw);
    if (result instanceof HTMLOListElement && Number.isSafeInteger(node.attrs?.start)) result.start = node.attrs!.start;
    if (kind === "taskList" && result instanceof HTMLElement) result.className = "note-preview-checklist";
    if (kind === "taskItem" && result instanceof HTMLElement) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = node.attrs?.checked === true;
      input.setAttribute("aria-label", "Выполнено: " + projectPlainText(node));
      input.onchange = () => toggleItem(node);
      const words = document.createElement("div");
      words.append(...children);
      if (input.checked) words.className = "note-preview-checked";
      label.append(input);
      result.append(label, words);
    } else result.append(...children);
    return result;
  }
  const fragment = document.createDocumentFragment();
  fragment.append(draw(doc));
  return fragment;
}

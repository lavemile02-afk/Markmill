// First launch only: what Markmill does and the four steps (shared/welcome.ts says when).
export function Welcome({ onDone }: { onDone: () => void }) {
  return (
    <section className="card welcome" aria-labelledby="welcome-title">
      <h2 id="welcome-title">Welcome to Markmill</h2>
      <p>Markmill turns PDF and EPUB files, recordings and videos into Markdown notes, for Obsidian or any other app. Everything runs on this computer: your files never leave it.</p>
      <ol>
        <li>Pick a tool on the left: PDF to Markdown, or Audio to Markdown. The first time, it downloads its engine.</li>
        <li>Choose the folder where the notes go (a folder of your Obsidian vault, for example).</li>
        <li>Drop files or a folder: they wait in the list, in the order you choose.</li>
        <li>Press Start. Pause at any time; a paused file resumes where it stopped, even after a restart.</li>
      </ol>
      <button className="primary" onClick={onDone}>
        Get started
      </button>
    </section>
  )
}

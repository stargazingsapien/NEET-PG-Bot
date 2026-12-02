const stages = [
  { number: "01", title: "Add your question bank", text: "Create a Google Sheet named NEETPG MCQ Bank with an MCQs tab. Use the Subject, Question, OptionA–D, Answer, Explanation column order.", tag: "Google Sheets" },
  { number: "02", title: "Connect the bot and AI", text: "Create a Telegram bot with BotFather and a Gemini API key. Add both, plus your allowed Telegram user IDs, as Vercel environment variables.", tag: "Telegram · Gemini" },
  { number: "03", title: "Deploy the webhook", text: "Deploy this project to Vercel, then register https://your-domain.vercel.app/api/telegram as the Telegram webhook using the setup command in the README.", tag: "Vercel Functions" },
];

function App() {
  return <main className="shell">
    <nav className="topbar"><a className="brand" href="#top"><span className="brand-mark">✳</span> StudyRounds</a><span className="top-note"><i /> PRIVATE STUDY BOT</span></nav>
    <section className="hero" id="top">
      <div className="hero-copy"><div className="eyebrow"><span>NEET-PG</span><b>·</b> YOUR PERSONAL QUIZ COMPANION</div>
        <h1>One question closer<br />to <em>your white coat.</em></h1>
        <p className="lede">A focused Telegram quiz bot for your NEET-PG prep. Practice from your own MCQ bank, then ask AI for a fresh clinical vignette or a clearer explanation.</p>
        <a className="primary" href="#setup">Set up your bot <span>↗</span></a>
        <div className="proof"><div className="avatars"><span>✚</span><span>Rx</span><span>✳</span></div><span>Your questions. Your pace. Your private bot.</span></div>
      </div>
      <div className="phone-wrap"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="phone"><div className="phone-head"><span>‹</span><div className="avatar">✚</div><div><strong>NEET-PG Tutor</strong><small>bot</small></div><span className="dots">•••</span></div>
        <div className="chat"><div className="date">TODAY</div><div className="bubble greeting">Ready for a quick round? 🩺<small>09:41</small></div><div className="bubble question"><span className="subject">CARDIOLOGY · Q 128</span><p>A 62-year-old presents with sudden-onset chest pain radiating to the back. Which is the most likely diagnosis?</p><div className="option">A&nbsp; Pulmonary embolism</div><div className="option selected">B&nbsp; Aortic dissection <b>✓</b></div><div className="option">C&nbsp; Acute pericarditis</div><div className="option">D&nbsp; Tension pneumothorax</div><small>09:42</small></div><div className="bubble answer">✅ Correct! Aortic dissection<small>09:42</small></div><div className="reply-row"><span>🧠 Rule out options</span><span>➡ Next MCQ</span></div></div><div className="input"><span>Message</span><span>●</span></div></div><div className="float float-top"><span>✦</span> AI-powered explanations</div><div className="float float-bottom">✚ <span>Built for focused revision</span></div></div>
    </section>
    <section className="feature-row"><div><span className="feature-icon">▤</span><div><strong>Your MCQ bank</strong><small>Google Sheets, easy to update</small></div></div><div><span className="feature-icon mint">↗</span><div><strong>Fresh clinical cases</strong><small>AI-generated when you want one</small></div></div><div><span className="feature-icon peach">⌘</span><div><strong>Instant rule-outs</strong><small>Understand every distractor</small></div></div></section>
    <section className="setup" id="setup"><div className="setup-intro"><div className="eyebrow">UP AND RUNNING IN THREE STEPS</div><h2>Your study flow,<br /><em>all in one place.</em></h2><p>The web page is your project home. Your actual quiz experience lives inside Telegram.</p><a href="https://telegram.org/" target="_blank" rel="noreferrer">Open Telegram <span>↗</span></a></div><div className="steps">{stages.map(s=><article className="step" key={s.number}><div className="step-number">{s.number}</div><div><span className="tag">{s.tag}</span><h3>{s.title}</h3><p>{s.text}</p></div><span className="step-arrow">↗</span></article>)}</div></section>
    <footer><a className="brand" href="#top"><span className="brand-mark">✳</span> StudyRounds</a><span>Made for the next step in your journey.</span><span>React · Vercel · Google Sheets · Gemini</span></footer>
  </main>;
}

export default App;

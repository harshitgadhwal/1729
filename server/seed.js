/**
 * Original seeded catalog. Each document is plain text split into pages,
 * which the reader paginates and the AI layer indexes.
 */

const doc = (id, title, author, category, description, tags, cover, premium, pages) => ({
  id,
  title,
  author,
  category,
  description,
  tags,
  cover,
  premium,
  pages: pages.map((p) => p.trim()),
  stats: { views: 0, reads: 0, likes: 0 },
});

export function seedDocuments() {
  return [
    doc(
      'doc_quiet_engine',
      'The Quiet Engine',
      'Priya Raman',
      'Business',
      'How compounding systems — money, trust and skill — quietly decide most long-term outcomes, and how to build them on purpose.',
      ['compounding', 'systems', 'finance', 'long-term', 'habits'],
      { from: '#1e3a8a', to: '#0ea5e9' },
      false,
      [
        `Most outcomes that look sudden are actually the visible end of something slow. A company becomes an overnight success in the twelfth year of an unremarkable habit. A portfolio crosses a life-changing threshold because nothing interrupted it for a decade. The quiet engine of compounding does not announce itself; it simply keeps multiplying whatever you feed it, including the things you feed it by accident.

Compounding has three requirements, and every one of them is easy to break. The first is a positive rate: a small edge that repeats. The second is time, which cannot be bought or compressed. The third is the absence of interruption — no withdrawal, no reset, no catastrophic loss that forces you to start over. Investors spend years chasing the first requirement and almost no time protecting the third.

The mistake is treating compounding as a financial idea. It applies wherever a gain becomes the input to the next gain. Skills compound because a little more fluency makes the next project cheaper. Trust compounds because a kept promise makes the next promise easier to believe. Health compounds because a night of good sleep makes tomorrow's decisions slightly better.`,
        `Compounding systems share a recognisable shape. Early on they look flat and unrewarding, which is precisely why most people abandon them. Then there is a knee in the curve where the accumulated base starts to matter more than the daily input, and the same effort begins producing outsized results. The tragedy of the flat part is that it filters out exactly the people who would have benefited most.

There is a second, darker compounding. Processes that fail quietly compound too: a backlog nobody clears, a small inconsistency nobody raises, a debt of favours nobody repays. Because these worsen gradually, they feel like background noise until the day they become the whole story. A useful discipline is to audit your negative compounding with the same seriousness you apply to your savings.

The practical translation is unglamorous. Choose one or two engines, make the daily input embarrassingly small so that it survives bad weeks, and then defend continuity above intensity. Boring persistence beats heroic bursts, because the engine only cares about the sequence, not the intention behind it.`,
        `To make the engine visible, write down your current engines and rate each one on three axes: is the rate positive, is it likely to stay positive, and what would interrupt it? Most people discover that a single interruption risk — a job that resets their schedule, a relationship that absorbs their savings, a lack of any reserve — is the real constraint on their future.

Reserves deserve special attention because they are the shock absorber of every compounding system. A modest cushion converts a crisis from a reset into a delay. This is why the first financial goal is rarely the highest return; it is the ability to keep the engine running through a bad month.

Finally, be patient with your measurement. Compounding is easier to see in hindsight than to feel in the present. You will rarely notice the day it starts working, so set a review cadence — quarterly, not daily — and let the engine do the arithmetic while you protect the conditions that let it run.`,
      ]
    ),
    doc(
      'doc_attention_design',
      'Designing for Attention',
      'Marcus Feld',
      'Technology',
      'A field guide to interface craft in the age of infinite feeds: what earns attention honestly, and what merely steals it.',
      ['design', 'ux', 'attention', 'product', 'ethics'],
      { from: '#7c3aed', to: '#ec4899' },
      false,
      [
        `Attention is the only resource every product competes for and almost none of them account for. Teams measure clicks, sessions and retention, but these are consequences of attention, not the thing itself. Designing for attention starts by naming what the user is actually trying to do, and then removing everything that stands between them and doing it.

The most common failure is designing for the metric instead of the moment. A notification that lifts a daily-active number by two per cent but arrives during dinner is a tax levied on the user's life. Over time, users do not conclude that your product is engaging; they conclude that it is inconsiderate, and they delete it in a quiet week when they have finally had enough.

Honest interfaces have three properties. They are legible: a new user can tell what the screen is for within five seconds. They are predictable: the same gesture does the same thing every time. And they are reversible: mistakes are cheap because undo exists everywhere a user can act.`,
        `Legibility is largely a matter of hierarchy. When everything is emphasised, nothing is. Pick one primary action per screen, give secondary actions a quieter treatment, and let the rest live behind a menu. Type scale, spacing and contrast should be doing most of the work so that the layout reads correctly even before a single word is processed.

Predictability is where visual design meets trust. Motion is useful when it explains a change of state — a panel sliding in from the edge it belongs to — and harmful when it exists to show off. Animations longer than a few hundred milliseconds start to feel like a toll, especially for the users who visit your product forty times a day.

Reversibility is the cheapest form of kindness. Destructive actions should be recoverable for at least a few seconds, and good products keep a short grace period before a delete becomes real. When undo is universal, users explore confidently, and confident exploration is how people actually learn an interface.`,
        `The hard question is what to optimise when attention is finite. Consider a feed: the goal is not to maximise time spent, which is a poor proxy for value, because it rewards confusion as easily as delight. Instead, measure whether sessions end in a satisfying state — a saved item, a completed task, a decision made. A feed that helps people leave with something is worth returning to; a feed that keeps them scrolling because stopping feels like failure is renting attention it cannot keep.

There is a design pattern that resolves most of this: make the exit obvious and the value explicit. Show people what they have gained, let them save it, and remind them later on their terms rather than yours. This is slower growth and better growth.

Attention design is ultimately an ethical practice as much as a visual one. Every screen is a claim about what deserves the next few minutes of someone's life. Make the claim honestly, and the interface will not have to fight for the user's trust.`,
      ]
    ),
    doc(
      'doc_sleep_architect',
      'The Sleep Architect',
      'Dr. Lena Ortiz',
      'Wellness',
      'A practical blueprint for rebuilding rest: sleep cycles, light, schedule design and the evening routines that actually change how you wake up.',
      ['sleep', 'health', 'routines', 'recovery', 'focus'],
      { from: '#0f172a', to: '#334155' },
      true,
      [
        `Sleep is not one state but a sequence of stages that repeat in cycles of roughly ninety minutes. Early in the night the body prioritises deep sleep, when physical repair and memory consolidation are strongest. Later cycles are dominated by rapid-eye-movement sleep, which supports emotional processing and creative association. Because the last cycles are REM-heavy, cutting a night short from eight hours to six removes a disproportionate share of the most valuable stage.

This is why the schedule matters more than the total. Going to bed and waking at consistent times stabilises the internal clock that times hormone release, body temperature and alertness. When the clock is steady, falling asleep becomes a transition; when it drifts, every night is a negotiation.

Light is the strongest lever you have over that clock. Morning daylight — ideally outdoors within an hour of waking — signals the day has begun and starts a timer for evening sleepiness. Bright light late at night does the opposite, which is why a phone at midnight is so effective at postponing rest.`,
        `Design the day backwards from your wake time. Decide when you want to wake, then treat the hour before bed as a runway rather than a battle. A runway has three zones. The first is a wind-down window of about thirty minutes: screens dimmed, bright lamps replaced with low warm light, and the final decisions of the day already made. The second is a physiological cooling step; the body drops in core temperature to initiate sleep, so a warm shower followed by a cool room does real work.

The third zone is a simple rule for the waking hours: no caffeine after early afternoon. Caffeine blocks the drowsiness signal rather than removing the underlying sleep pressure, and its half-life means an afternoon coffee is still measurably present at your intended bedtime.

The most neglected element is the waking half of the loop. Ten minutes of morning light, a glass of water, and a consistent wake time are the inputs that make the following night easier. Most people try to fix sleep at night, when the leverage is actually in the first hour of the morning.`,
        `When sleep is inconsistent, resist the temptation to add more time in bed. Extra hours spent lying awake teach the brain that bed is a place for thinking and worrying. A better approach is compression: set a fixed wake time, keep the bedtime late enough that you are genuinely sleepy, and let sleepiness — not the clock — pull the start of the night earlier over several weeks.

Write down the one thing that limits the night. For many people it is a late light source; for others it is an unscheduled evening that keeps the mind busy with unfinished tasks. Put the loose ends on paper an hour before sleep so the mind is not holding them.

Finally, treat sleep as infrastructure rather than a reward. Days that feel hopelessly crowded are exactly the days when regular sleep pays for itself in decisions not made badly. The goal is not a perfect night — it is a repeatable one.`,
      ]
    ),
    doc(
      'doc_microscope',
      'Small Machines, Big Leaps',
      'Tomas Brand',
      'Science',
      'A short history of the microscope: how lenses moved the boundary of observable reality and what it did to science.',
      ['science', 'history', 'optics', 'microscope', 'cells'],
      { from: '#065f46', to: '#84cc16' },
      false,
      [
        `The microscope began as a surplus of spectacle-making skill. Seventeenth-century Dutch lens grinders noticed that placing one small lens near another revealed textures invisible to the eye, and instrument makers in a handful of towns competed to make the effect stronger. There was no grand theory of biology behind the early devices; there was a workshop technique and a willingness to look closely.

What changed when people looked was the definition of a fact. The known world had ended at the limit of vision: thread, dust, the edge of a mould. Suddenly cloth was a lattice of fibres, pond water was a population, and the surface of an insect was a landscape of hairs. The microscope did not merely add information. It multiplied categories of things that could exist.

The necessary partner was drawing. Early observations travelled as ink on paper because there was no way to capture an image otherwise, and the quality of an instrument's reputation often rested on the draughtsmanship of its observer.`,
        `The technical constraints were severe and instructive. Lenses were tiny, and the smaller the lens, the sharper the view but the less light reached the eye. Illumination therefore became half the craft: mirrors, lamps, and samples cut or squeezed into sheets thin enough to pass light through. Every improvement in what scientists could see involved solving a problem in an adjacent field — glass purity, grinding precision, or simply the patience to look for a long time without moving the subject.

The most durable contribution was the realisation that a thin slice of material is a whole world if the scale is right. Slicing, staining and fixing techniques emerged in the following two centuries, and each one reconfigured what a naturalist could claim. Observation stopped being a matter of looking hard and became a discipline of preparation.

This also created a new kind of dispute. Claims at the limit of the instrument were hard to verify independently, and the literature filled with arguments about whether a structure was real or an artefact of the glass. The resolution was the same one that still governs science: describe the preparation well enough that someone in another town can repeat it.`,
        `Modern microscopy moved deeper than lenses by exploiting effects that only appear at small scales. Electrons, which behave like waves short enough to resolve the interior of a cell, replaced or supplemented light. Scanning probes permitted the tracing of individual atoms. Fluorescence let specific molecules be lit while the rest of the specimen stayed dark, which turned observation into a way of testing hypotheses rather than merely making pictures.

But the pattern has never changed: a new instrument arrives, the boundary of the observable jumps, and a generation of questions that were previously untestable becomes routine. The researcher who can see further is rarely the one who wins the argument; more often, everyone who had argued gets to see the answer at once.

The lesson is that progress in science is often less a contest of theories than an accumulation of instruments. The lens was not a theory, but it decided which theories were affordable.`,
      ]
    ),
    doc(
      'doc_fermentation',
      'Salt, Smoke, and Patience',
      'June Alcaraz',
      'Lifestyle',
      'A cook’s field guide to fermentation: the salted, the smoked and the slow, from a first jar of sauerkraut to a hot-smoked trout.',
      ['cooking', 'fermentation', 'food', 'kitchen', 'craft'],
      { from: '#9a3412', to: '#f59e0b' },
      true,
      [
        `Fermentation is controlled decay, and the whole craft is about who wins. Leave food alone at the right temperature with the right amount of salt, and a crowd of lactic-acid bacteria takes over, producing tang and preserving the vegetables long past the season they were picked. The salt is not there to flavour the brine; it is there to make the environment unfriendly to most of the wrong microbes, while the right ones tolerate it and thrive.

The working ratio for vegetable brines is two per cent salt by weight of vegetable and water combined. Two per cent is mild and fast; three per cent is slower and keeps longer. Below one and a half per cent you are gambling, because moulds and yeasts can outcompete your bacteria. Weigh, do not eyeball — a handful of salt changes completely depending on the size of the hand.

Everything else is about giving the brine bacteria a comfortable head start. Submerge the solids under the liquid, keep the vessel closed from air but open to pressure, and let gas escape.`,
        `The practical schedule is simple enough to run on the kitchen counter. Shred cabbage coarsely, salt it so it weeps, press it into a jar so the liquid rises above the leaves, and weigh it down. Within a day it will begin to bubble and smell sour; in two or three weeks it will taste finished. A cooler spot slows the process and softens the acidity; a warmer one accelerates everything, including the possibility of a mushy result.

Salt plus smoke plus time covers the other family of preserving traditions. Curing is the same salt logic applied to meat and fish: draw out free water, lower the activity that spoilage organisms need, and add smoke for flavour and to keep surface microbes from settling. Small fish like trout or mackerel cure in a night. A thick cure takes days, and the longer the cure the more careful the drying and the more attentive the temperature.

The only instrument you truly need is your nose. If a ferment smells sour and bright, it is healthy. If it smells of rot or sweat, or looks fuzzy in colours other than white, start again.`,
        `The craft rewards small failures. The first sauerkraut is rarely perfect, but the second is better because you learned the salt level by taste and the press by touch. Fermentation also changes your relationship with ingredient quality: vegetables at their peak get put away in jars instead of forgotten in a drawer, and the same vegetables return in winter as a condiment that tastes of their season.

Scale is a choice. One jar is enough to learn the rhythm. Three jars let you compare ratios and temperatures at once and discover what your kitchen genuinely prefers. Keep a ledger and write down the date, the salt percentage and the temperature; the second batch is where the notes start paying off.

Above all, be patient. The reward for waiting is a food that tastes like more than the sum of its parts, and the reward for understanding is the ability to make it again, on purpose.`,
      ]
    ),
    doc(
      'doc_lantern_map',
      'The Lantern Keeper’s Map',
      'I. R. Vale',
      'Fiction',
      'A short story about a keeper, a drowned chart and the light that is kept on for the sake of a ship that may never come.',
      ['story', 'fiction', 'lighthouse', 'short story', 'courage'],
      { from: '#1e1b4b', to: '#6366f1' },
      false,
      [
        `The lighthouse had kept a light for one hundred and forty years, and in that time it had been wrong about the sea only once. The keeper, a broad quiet woman named Ellery, had learned the tower's language in the way that one learns the language of a house: which stair complained, which pane rattled, which hour of night the oil ran thin. She lived on the loudest floor and slept when the sea slept, which was rarely.

In the spring of the flood year, a crate came up the shingle with the tide. Inside, wrapped in waxed canvas and tasting of salt, was a chart of the coast drawn in a hand nobody recognised. Ellery spread it across the watch room floor and found that it disagreed with the tower's own records. Where the charts said one reef, the new one showed open water. Where they showed safe passage, it showed a wall of teeth.

She checked the old logs. Three ships had gone down in that stretch of coast in the last decade, and everyone had blamed the weather.`,
        `Ellery was not a woman who acted quickly, which was why the village trusted her. She wrote to the harbour office in the capital and received in reply a letter that praised her diligence and suggested that charts of unknown provenance should be treated with caution. The letter also reminded her that the tower's lamps were to be lit on schedule, whatever else was decided.

That night she lit the lamp at the appointed hour and stood in the watch room listening to the wind take the heavy glass. It was the usual light: a long slow sweep across the mouth of the bay, familiar to every fisherman's wife as the sound of her door at night. But if the map was right, the sweep was telling the truth to the wrong piece of water.

She went down to the boathouse and rowed out at the turning of the tide with a plumb line and a heavy stone. In the grey hour before dawn she found the reef exactly where the old chart said it was not, and in the same hour she found the open channel where the new chart had drawn it. The water did not care which document she had believed.

By morning she had a decision, and it was not the one the harbour office would have made.`,
        `She took down the tower's own chart and hung the stranger's map in its place, then cut two new marks into the tower's log. When the inspector arrived a week later, he asked by what authority she had replaced a century-old record with a drawing fished from the sea. She said that the rock had answered the question, and offered to row him out to it at the turning of the tide.

The inspector declined, but something had changed in him by the time he left. He said the lamp should be lit differently until the office had investigated: a short flash northward, to steer the boats away from the reef. Ellery agreed. She had kept the light for fourteen years without once being wrong about the sea, and she did not intend to begin now.

The ship that came in on the next full moon was a grain carrier from the southern coast, its captain half asleep and its charts ten years out of date. It anchored in the channel that the drowned map had opened, and the crew walked to the village to ask who had moved the rocks.`,
      ]
    ),
    doc(
      'doc_learning_loops',
      'Learning in Loops',
      'Sam Okafor',
      'Education',
      'A practical system for studying that sticks: retrieval, spacing, interleaving and the difference between feeling informed and being able to use it.',
      ['study', 'learning', 'memory', 'education', 'practice'],
      { from: '#0e7490', to: '#22d3ee' },
      true,
      [
        `Most studying is really re-reading dressed up as effort. Re-reading feels productive because the material becomes more familiar, and familiarity is easy to mistake for knowledge. The problem is that recognition is far easier than recall. A sentence on the page looks obvious in ways that it never looks obvious off the page, which is why students leave a chapter feeling confident and then find nothing left under pressure.

The reliable way to learn is to make yourself retrieve. Close the text, write down what it said, then check what you got wrong. Retrieval feels worse than re-reading precisely because it is working: each successful attempt strengthens the memory more than another pass over the same words, and every failed attempt identifies exactly what needs another look.

So the loop is simple: cover the text, recall, check, and note the gap. The note is the point. Noting what you missed turns studying from a length of time into a sequence of specific repairs.`,
        `Spacing follows naturally from the loop. Reviewing material after a short delay makes it stick better than reviewing it immediately, and longer intervals are tolerable as the memory strengthens. A workable rhythm is to revisit a topic after a day, then after a week, then after a month. Each return costs a few minutes and does more than an hour of extra reading on the first night.

Interleaving is the second lever and it feels even worse than spacing. Practise related skills in mixed order instead of blocking them. A learner who does ten of one type of problem followed by ten of another gets quick results inside the session, then underperforms when the problems are mixed in exam conditions. Mixing forces the learner to identify which method a problem calls for, and that identification is half the skill.

There is a limit. Interleaving works best on related skills and poorly on a first attempt at anything new, where some initial familiarity is needed before mixing makes sense.`,
        `Explaining is the check that closes the loop. When you can explain a concept to someone who does not share your vocabulary, and answer their questions without reaching back to the page, the knowledge is organised. If the explanation collapses at the first question, the gap is now visible, which is worth more than another quiet hour of reading.

Put it together into a weekly rhythm. Read or listen once for orientation. Write the recall questions that matter, give yourself the answers blind, and mark what you missed. Spread those questions across the following days and keep a short list of the ones still failing. Mix topics when you practise. Explain the hardest thing to someone, or to an empty chair.

The point is not to study more but to study in a way that leaves evidence. Familiarity is a feeling; retrieval is a measurement.`,
      ]
    ),
  ];
}

export function seedUsers() {
  return [
    { email: 'demo@infinishelf.ai', name: 'Demo Reader', password: 'infinishelf123', plan: 'plus' },
    { email: 'free@infinishelf.ai', name: 'Free Reader', password: 'free1234', plan: 'free' },
  ];
}

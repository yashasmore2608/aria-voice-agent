> **DRAFT. Rewrite this in your own words, then delete this line.** The facts below are true of this code, but the brief asks for your words, and they will ask you about them.

# Decisions

## Who uses this

**The customer** is probably annoyed already, on a phone speaker, mixing Hindi and English. They want one correct answer fast. **The support manager** is not on the call. They set how Aria sounds beforehand and check afterwards what she said.

## Three choices

**1. My own pipeline instead of a voice platform or a realtime model.**
I rejected Vapi and similar platforms because they hide turn-taking, which is what I would be asked to explain. I rejected speech-to-speech models because the audio comes straight out of the model, so I could not check a sentence before the customer hears it. With separate steps, every panel control applies from the next reply, and a guard can stop a bad sentence. The cost is that I had to write interruptions and silence handling myself.

**2. One provider, Sarvam, for all three steps.**
I first planned to use Groq for the model. Its free plan now allows 100 requests a day, which is only a few test calls. Sarvam is made for Hindi and Hinglish, has a speed setting on every request and needs one key. The cost is that if Sarvam is down, everything is down. A second model on the same account covers overload, but not an outage.

**3. Rules in code, with the prompt as the first layer only.**
`cancel_order` checks verification, then the status, then that Aria's last line asked about that exact order and the customer clearly said yes. The database update repeats the status check. I rejected trusting the prompt, because a customer can argue with a prompt. The cost is that Aria sometimes asks "shall I cancel?" once more than a person would.

## One thing the AI got wrong

To handle people pausing in the middle of a sentence, the AI wrote a check that waits longer if the line ends in words like "is", "my" or "order". But "I want to cancel my order" is a complete sentence, so Aria sat silent for an extra 1.3 seconds on the most common request. All tests passed. It showed up because the response time is printed on every reply: that one said 1.9 s and the others about 1 s. The fix was to wait only after words that cannot end a sentence, and there is now a test for it.

## What breaks first with 50 calls at once

The language model. The Sarvam pay-as-you-go limit is 60 model requests a minute. I estimate a busy call makes about 5 a minute, so it is full at around 12 calls. Voice and speech to text allow 150 a minute each and would go next. The Node server itself is mostly passing audio along. Today the app accepts 5 calls and tells the sixth that all lines are busy. For 50, I would move to a higher Sarvam plan first. Vercel can already start more copies of the server, and each call reads its settings from the shared database, but the 5-call limit is counted per copy, so I would move that count into the database too.

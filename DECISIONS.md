# Decisions

## Who uses this

**The customer** has a problem with an order and wants a quick, correct answer, in English, Hindi or a mix of both. **The support manager** is not on the call. They decide how Aria should sound, and check afterwards what she told the customer.

## Three choices

**1. My own pipeline: speech to text, then a language model, then a voice.**
I rejected platforms like Vapi because they handle the turn-taking for me, and I wanted to be able to explain that part. I rejected realtime voice models because their audio comes straight out, so I could not check a sentence before the customer hears it. With separate steps, the code checks each sentence first, and every setting in the panel works from the next reply. The downside is that interruptions and silence had to be handled in my own code.

**2. Sarvam for all three steps.**
It is built for Indian languages, handles Hinglish, has a speed control, and needs only one key. I rejected Groq for the language model because its free plan allowed only 100 requests a day, which is a few test calls. The downside is that if Sarvam is down or my credits run out, Aria stops.

**3. The important rules are in code, not only in the prompt.**
Before cancelling, the code checks that the caller is verified, the order is still in Processing, and the customer clearly said yes to that exact order. I rejected relying on the prompt alone, because a customer can talk a model out of its instructions. The downside is that Aria sometimes asks for confirmation once more than a person would.

## One thing the AI got wrong

The AI told me the app was ready and its tests had passed. When I opened the link, the page would not load. The app was not running, and even when it was, it answered on only one kind of local address, so some browsers could not open it. Checking that also showed that the development server could restart by itself and cut off a call. The AI had missed both problems because its tests started the server in a different way from `npm run dev`. After the fix, it tested full calls through the same page I use. I learned to open the app myself and not rely only on passing tests.

## What breaks first with 50 calls at once

The language model. My Sarvam plan allows 60 model requests a minute, and my own test calls used about 7 a minute each, so the limit is reached at around 8 calls. The app avoids this by taking 5 calls at a time and telling the next caller that all lines are busy. For 50 calls I would first need a higher Sarvam limit. I would also move the 5-call count into the database, because Vercel can run several copies of the server and each copy counts only its own calls.

# Matkaoptimointi / Travel Optimiser

A bilingual door-to-door travel comparison prototype using React, TypeScript and Cloudflare Workers. The demonstration uses public locations in Finland and the UK. Prices can be incomplete. The application does not sell tickets.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
npm test
npm run dev
```

Open the URL printed by Wrangler. The included Worker configuration disables public Worker and preview URLs. Import `travel-profile.example.json` to see the profile format. Its addresses and work costs are fictional.

## Configure providers

Set provider credentials on the server. Use a local `.dev.vars` file for development or Worker secrets for a hosted instance.

| Feature | Configuration |
| --- | --- |
| Finnish address and transport searches | `DIGITRANSIT_API_KEY` |
| Flight search | `IGNAV_API_KEY`, `IGNAV_FREE_REQUEST_LIMIT` and your own D1 binding named `DB` |
| UK timetable search | `TRAVELTIME_APP_ID` and `TRAVELTIME_API_KEY` |

For flights, add your own D1 database to the Wrangler configuration. The flight search creates its usage table on first use and counts attempts against the configured cap. Set the cap to your available allowance. Use Cloudflare Access to restrict an installation that uses your credentials.

## Transitous prototype

The optional script queries public test points at Manchester Airport and Burntwood Library. It is separate from the Worker. Set `TRANSITOUS_CONTACT` to an email address or website for the application, as required by the service.

```sh
node scripts/probe-uk-transitous.mjs 2027-01-18T11:25:00Z 2027-01-24T06:50:00Z 750
```

Data sources and usage rules are listed by [Transitous](https://transitous.org/api/) and on its [sources page](https://transitous.org/sources/). Walking data uses [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Provider data and services are subject to their own terms.

## Licence

The project uses the MIT License. See [LICENSE](LICENSE).

## Enable the Transitous fallback

After publishing the source of your deployment under an open-source licence, set the Worker variable `TRANSITOUS_CONTACT` to an application contact URL or email address. An example contact URL is the project's public repository. Use this fallback only for light, non-commercial traffic under the [Transitous usage policy](https://transitous.org/api/).

When TravelTime reports unavailable timetables (error code 15), or when no TravelTime credentials are configured, the Worker can make one Transitous plan request for each requested direction. It sends a public airport reference point, Burntwood Library and the search time. UK transfer results show attribution to [Transitous data sources](https://transitous.org/sources/) and [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Transitous fares are left unknown. Routes with an unmeasured walk or a walk above the selected limit stay out of automatic ranking.

The fallback is opt-in. Use a protected Worker for private use. See the [Transitous privacy policy](https://transitous.org/privacy/) for request logging.

### UK transfer and flight diagnostics

In the March 2027 Manchester–Burntwood pilot, some station transfers returned a zero distance with a positive duration, including between distinct platforms. Transitous routed and detailed transfer options did not supply the missing distances for that return search. The experimental fare response did not contain usable fare products. The comparison retains an unknown walking distance and distinguishes it from exceeding the selected limit.

When Ignav search fails, the flight form shows the Worker's error stage or provider HTTP status when available. It does not show the provider response body. A Cloudflare preview check for HEL–MAN on 5–14 March 2027 subsequently returned HTTP 200 and flight offers. The cause of the earlier failed requests was not reproduced.

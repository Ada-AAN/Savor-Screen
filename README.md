# Savor & Screen

A recipe discovery app that pairs recipes from TheMealDB with movie and TV recommendations from TMDB. Recipe calorie values are estimates calculated from USDA FoodData Central ingredient data.

## Setup

1. Install Node.js 20.6 or newer.
2. Create a `.env` file in the project root (next to `package.json`).
3. Add your API credentials:

   ```env
   THEMEALDB_API_KEY=1
   USDA_FDC_API_KEY=your_usda_fdc_api_key
   TMDB_READ_ACCESS_TOKEN=your_tmdb_read_access_token
   ```

   TheMealDB's test key `1` is used for development; use your own key if you have one. Get a free USDA FoodData Central API key from its [API key signup](https://fdc.nal.usda.gov/api-key-signup). Alternatively, TMDB API v3 keys can be supplied as `TMDB_API_KEY`.
4. Run `npm start` and open [http://localhost:3000](http://localhost:3000).

The `.env` file is ignored by Git. Keep credentials on the server; the browser only calls this app's `/api` endpoints. Recipes still load without a USDA key, but calorie estimates will be unavailable.

## Deploying to Netlify

This project uses a Netlify Function to run its Express API. The `netlify.toml` file publishes the static frontend from `public`, places the function in `netlify/functions`, and rewrites `/api/*` requests to it.

1. Push the project to a GitHub repository. Do not commit `.env`; keep it ignored by Git.
2. In Netlify, choose **Add new site** > **Import an existing project** and select the repository.
3. Use the repository root as the base directory. The publish directory and functions directory are configured in `netlify.toml`; no frontend build command is needed.
4. In the Netlify site's environment-variable settings, add `THEMEALDB_API_KEY`, `USDA_FDC_API_KEY`, and `TMDB_READ_ACCESS_TOKEN`. Never put production credentials in frontend code or commit them.
5. Deploy the site. After changing environment variables, trigger a new deploy so the functions receive the updated values.

## API usage

- TheMealDB provides recipe search, categories, ingredient lists, instructions, and images. Similar recipes are selected from the same category.
- USDA FoodData Central supplies ingredient energy data for approximate calorie estimates. Ingredient names and measures are matched/converted heuristically; if servings are not listed, estimates assume four servings. Treat these values as estimates, not medical nutrition advice.
- TMDB provides trending films and TV shows, plus the details shown when a poster is selected.

Recipe filters include TheMealDB categories, ingredients, dietary preferences, and taste keywords. Cook-time filtering is not available because TheMealDB does not provide preparation times. USDA limits and unavailable ingredient matches may leave some calorie estimates unavailable.

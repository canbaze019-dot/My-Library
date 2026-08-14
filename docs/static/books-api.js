// Direct-from-browser calls to Open Library (CORS-enabled, no backend needed).

async function lookupIsbn(isbn) {
  try {
    const r = await fetch(
      `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&jscmd=data&format=json`
    );
    const data = (await r.json())[`ISBN:${isbn}`];
    if (data) {
      return {
        title: data.title || "",
        authors: (data.authors || []).map((a) => a.name).join(", "),
        publisher: (data.publishers || []).map((p) => p.name).join(", "),
        published_date: data.publish_date || "",
        cover_url: (data.cover && data.cover.medium) || "",
      };
    }
  } catch (err) {
    /* fall through */
  }
  return null;
}

const SUBJECT_TERMS = {
  fantasy: "Fantasy fiction",
  "sci-fi": "Science fiction",
  mystery: "Mystery fiction",
  romance: "Romance fiction",
  nonfiction: "Nonfiction",
  history: "History",
  biography: "Biography & Autobiography",
  horror: "Horror fiction",
  classics: "Classic literature",
  "young-adult": "Young adult fiction",
};

const OL_SEARCH_FIELDS = "key,title,author_name,cover_i,ratings_average,ratings_count,number_of_pages_median";

function bookFromOlDoc(doc, genre) {
  const title = (doc.title || "").trim();
  if (!title) return null;
  return {
    work_key: doc.key || null,
    title,
    authors: (doc.author_name || []).join(", "),
    cover_url: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : "",
    rating: doc.ratings_average || null,
    ratings_count: doc.ratings_count || 0,
    page_count: doc.number_of_pages_median || null,
    genre,
    source: "openlibrary",
  };
}

async function searchOpenLibraryBySubject(subjectTerm, genre, limit = 25) {
  try {
    const params = new URLSearchParams({
      q: `subject:"${subjectTerm}"`,
      limit: String(limit),
      sort: "rating",
      fields: OL_SEARCH_FIELDS,
    });
    const r = await fetch(`https://openlibrary.org/search.json?${params}`);
    const data = await r.json();
    return (data.docs || []).map((d) => bookFromOlDoc(d, genre)).filter(Boolean);
  } catch (err) {
    return [];
  }
}

async function searchOpenLibraryFreetext(query, limit = 8) {
  try {
    const params = new URLSearchParams({ q: query, limit: String(limit), fields: OL_SEARCH_FIELDS });
    const r = await fetch(`https://openlibrary.org/search.json?${params}`);
    const data = await r.json();
    return (data.docs || []).map((d) => bookFromOlDoc(d, "based on your pick")).filter(Boolean);
  } catch (err) {
    return [];
  }
}

function passesLengthFilter(book, lengthPref) {
  if (lengthPref !== "short" && lengthPref !== "long") return true;
  const pages = book.page_count;
  if (!pages) return true;
  return lengthPref === "short" ? pages < 320 : pages >= 320;
}

function qualityKey(book) {
  return (book.rating || 0) * 100000 + (book.ratings_count || 0);
}

async function getRecommendations({ genres, mood, length, favorite, ownedTitles }) {
  const validGenres = genres.filter((g) => g in SUBJECT_TERMS);
  if (validGenres.length === 0) return [];

  const perGenre = Math.max(3, Math.floor(12 / validGenres.length));
  const seenTitles = new Set();
  const results = [];

  for (const genre of validGenres) {
    let candidates = await searchOpenLibraryBySubject(SUBJECT_TERMS[genre], genre);
    candidates = candidates.filter((b) => passesLengthFilter(b, length));

    let rated = candidates.filter((b) => b.rating);
    let unrated = candidates.filter((b) => !b.rating);

    if (mood === "popular") {
      rated.sort((a, b) => qualityKey(b) - qualityKey(a));
    } else {
      rated = rated.filter((b) => (b.rating || 0) >= 3.5);
      rated.sort((a, b) => (a.ratings_count || 0) - (b.ratings_count || 0));
    }

    let addedForGenre = 0;
    for (const book of [...rated, ...unrated]) {
      if (addedForGenre >= perGenre) break;
      const key = book.title.trim().toLowerCase();
      if (!key || seenTitles.has(key) || ownedTitles.has(key)) continue;
      seenTitles.add(key);
      addedForGenre += 1;
      results.push(book);
    }
  }

  if (favorite && favorite.trim()) {
    const favoriteBooks = (await searchOpenLibraryFreetext(favorite.trim())).filter((b) =>
      passesLengthFilter(b, length)
    );
    for (const book of favoriteBooks) {
      const key = book.title.trim().toLowerCase();
      if (!key || seenTitles.has(key) || ownedTitles.has(key)) continue;
      seenTitles.add(key);
      results.push(book);
    }
  }

  return results;
}

async function getBookDetail(workKey) {
  let description = null;
  let ratingCounts = null;

  try {
    const r = await fetch(`https://openlibrary.org${workKey}.json`);
    const data = await r.json();
    const rawDesc = data.description;
    if (rawDesc && typeof rawDesc === "object") description = rawDesc.value;
    else if (typeof rawDesc === "string") description = rawDesc;
  } catch (err) {
    /* ignore */
  }

  try {
    const r = await fetch(`https://openlibrary.org${workKey}/ratings.json`);
    const data = await r.json();
    ratingCounts = data.counts || null;
  } catch (err) {
    /* ignore */
  }

  return { description, rating_counts: ratingCounts };
}

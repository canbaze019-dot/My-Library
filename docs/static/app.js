// ---------- view router ----------

function goto(viewName) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.getElementById(`view-${viewName}`).classList.add("active");
  window.scrollTo(0, 0);

  if (viewName === "library") loadBooksView(searchInput.value.trim());
  if (viewName !== "add" && scannerActive) stopScanner();
}

document.querySelectorAll("[data-goto]").forEach((el) => {
  el.addEventListener("click", () => goto(el.dataset.goto));
});

// ---------- auth (Sign in with Google + Drive storage) ----------

let books = [];
const authStatus = document.getElementById("auth-status");
const signInBtn = document.getElementById("google-signin-btn");

async function persistBooks() {
  await saveLibrary(books);
}

async function afterSignIn() {
  goto("home");
  authStatus.textContent = "";
  try {
    books = await loadLibrary();
  } catch (err) {
    books = [];
    authStatus.textContent = "Signed in, but couldn't load your library from Drive. Try reloading.";
  }
}

async function bootstrap() {
  if (typeof google === "undefined" || !google.accounts) {
    authStatus.textContent = "Could not load Google Sign-In — check your internet connection.";
    return;
  }
  initGoogleAuth();
  if (loadStoredToken()) {
    afterSignIn();
  } else {
    goto("auth");
  }
}

signInBtn.addEventListener("click", async () => {
  authStatus.textContent = "";
  signInBtn.disabled = true;
  try {
    await signIn();
    await afterSignIn();
  } catch (err) {
    authStatus.textContent = "Sign-in was cancelled or failed. Please try again.";
  } finally {
    signInBtn.disabled = false;
  }
});

document.getElementById("sign-out-btn").addEventListener("click", () => {
  signOut();
  books = [];
  goto("auth");
});

window.addEventListener("load", bootstrap);

// ---------- procedural bookshelf background ----------

function buildBookshelf() {
  const g = document.getElementById("shelf-rows");
  if (!g) return;
  const ns = "http://www.w3.org/2000/svg";
  const spineColors = ["#c45c3d", "#e0a94a", "#5e8269", "#4f6c8f", "#a3455a", "#d9c27a", "#3c3a36"];
  const shelfHeight = 130;
  const rows = Math.ceil(800 / shelfHeight);

  for (let row = 0; row < rows; row++) {
    const y = row * shelfHeight;

    const plank = document.createElementNS(ns, "rect");
    plank.setAttribute("x", "0");
    plank.setAttribute("y", y + shelfHeight - 14);
    plank.setAttribute("width", "400");
    plank.setAttribute("height", "14");
    plank.setAttribute("fill", "#7a5230");
    g.appendChild(plank);

    let x = 6;
    while (x < 394) {
      const w = 14 + Math.random() * 16;
      const h = shelfHeight - 24 - Math.random() * 20;
      if (x + w > 396) break;
      const book = document.createElementNS(ns, "rect");
      book.setAttribute("x", x);
      book.setAttribute("y", y + shelfHeight - 14 - h);
      book.setAttribute("width", w - 2);
      book.setAttribute("height", h);
      book.setAttribute("rx", "1.5");
      book.setAttribute("fill", spineColors[Math.floor(Math.random() * spineColors.length)]);
      g.appendChild(book);
      x += w;
    }
  }
}

buildBookshelf();

// ---------- library (Add + Browse) shared bits ----------

const isbnForm = document.getElementById("isbn-form");
const isbnInput = document.getElementById("isbn-input");
const addStatus = document.getElementById("add-status");
const searchInput = document.getElementById("search-input");
const grid = document.getElementById("book-grid");
const libCount = document.getElementById("lib-count");

let searchTimer = null;

function showStatus(el, message, kind) {
  el.textContent = message;
  el.className = `status ${kind || ""}`;
  if (kind === "ok") {
    setTimeout(() => {
      if (el.textContent === message) el.textContent = "";
    }, 2500);
  }
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

function renderBooks(list) {
  libCount.textContent = list.length ? `${list.length} book${list.length === 1 ? "" : "s"}` : "";
  grid.innerHTML = "";
  if (list.length === 0) {
    grid.innerHTML = `<div class="empty-state">No books yet — add one to get started.</div>`;
    return;
  }
  for (const book of list) {
    const card = document.createElement("div");
    card.className = "book-card";
    const cover = book.cover_url
      ? `<img class="cover" src="${book.cover_url}" alt="">`
      : `<div class="cover placeholder">${escapeHtml(book.title)}</div>`;
    card.innerHTML = `
      <button class="delete-btn" title="Remove">&times;</button>
      ${cover}
      <div class="title">${escapeHtml(book.title)}</div>
      <div class="authors">${escapeHtml(book.authors || "Unknown author")}</div>
    `;
    card.querySelector(".delete-btn").addEventListener("click", () => deleteBook(book.id));
    grid.appendChild(card);
  }
}

function filterBooks(query) {
  const sorted = [...books].sort((a, b) => (b.added_at || "").localeCompare(a.added_at || ""));
  if (!query) return sorted;
  const q = query.toLowerCase();
  return sorted.filter(
    (b) =>
      (b.title || "").toLowerCase().includes(q) ||
      (b.authors || "").toLowerCase().includes(q) ||
      (b.isbn || "").toLowerCase().includes(q)
  );
}

function loadBooksView(query) {
  renderBooks(filterBooks(query));
}

async function deleteBook(id) {
  books = books.filter((b) => b.id !== id);
  await persistBooks();
  loadBooksView(searchInput.value.trim());
}

async function addByIsbn(isbn) {
  showStatus(addStatus, "Looking up...", "");

  const existing = books.find((b) => b.isbn === isbn);
  if (existing) {
    showStatus(addStatus, `Already in your library: "${existing.title}"`, "err");
    return;
  }

  const info = await lookupIsbn(isbn);
  const book = {
    id: crypto.randomUUID(),
    isbn,
    title: (info && info.title) || `Unknown book (${isbn})`,
    authors: (info && info.authors) || "",
    publisher: (info && info.publisher) || "",
    published_date: (info && info.published_date) || "",
    cover_url: (info && info.cover_url) || "",
    added_at: new Date().toISOString(),
  };

  books.push(book);
  try {
    await persistBooks();
    showStatus(addStatus, `Added: "${book.title}"`, "ok");
  } catch (err) {
    books.pop();
    showStatus(addStatus, `Couldn't save to Drive: ${err.message}`, "err");
  }
}

isbnForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const isbn = isbnInput.value.trim();
  if (!isbn) return;
  isbnInput.value = "";
  addByIsbn(isbn);
});

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadBooksView(searchInput.value.trim()), 250);
});

// ---------- camera barcode scanning ----------

const startScanBtn = document.getElementById("start-scan-btn");
const stopScanBtn = document.getElementById("stop-scan-btn");
let html5QrCode = null;
let scannerActive = false;
let lastScanTime = 0;

async function startScanner() {
  if (scannerActive) return;
  html5QrCode = new Html5Qrcode("qr-reader");
  try {
    await html5QrCode.start(
      { facingMode: "environment" },
      {
        fps: 10,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const edge = Math.floor(Math.min(viewfinderWidth, viewfinderHeight) * 0.75);
          return { width: edge, height: Math.floor(edge * 0.55) };
        },
      },
      onScanSuccess,
      () => {}
    );
    scannerActive = true;
    startScanBtn.classList.add("hidden");
    stopScanBtn.classList.remove("hidden");
  } catch (err) {
    showStatus(addStatus, "Couldn't access the camera — check permissions, or type the ISBN below.", "err");
  }
}

async function stopScanner() {
  if (!scannerActive || !html5QrCode) return;
  try {
    await html5QrCode.stop();
    html5QrCode.clear();
  } catch (err) {
    /* ignore */
  }
  scannerActive = false;
  startScanBtn.classList.remove("hidden");
  stopScanBtn.classList.add("hidden");
}

function onScanSuccess(decodedText) {
  const now = Date.now();
  if (now - lastScanTime < 3000) return;
  lastScanTime = now;
  const isbn = decodedText.replace(/[^0-9Xx]/g, "");
  addByIsbn(isbn);
}

startScanBtn.addEventListener("click", startScanner);
stopScanBtn.addEventListener("click", stopScanner);

// ---------- discover quiz ----------

const selectedGenres = new Set();
let selectedMood = "popular";

document.querySelectorAll("#genre-options .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const genre = chip.dataset.genre;
    if (selectedGenres.has(genre)) {
      selectedGenres.delete(genre);
      chip.classList.remove("selected");
    } else {
      selectedGenres.add(genre);
      chip.classList.add("selected");
    }
  });
});

document.querySelectorAll("#mood-options .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("#mood-options .chip").forEach((c) => c.classList.remove("selected"));
    chip.classList.add("selected");
    selectedMood = chip.dataset.mood;
  });
});
document.querySelector('#mood-options .chip[data-mood="popular"]').classList.add("selected");

let selectedLength = "any";
document.querySelectorAll("#length-options .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("#length-options .chip").forEach((c) => c.classList.remove("selected"));
    chip.classList.add("selected");
    selectedLength = chip.dataset.length;
  });
});
document.querySelector('#length-options .chip[data-length="any"]').classList.add("selected");

const favoriteInput = document.getElementById("favorite-input");

const suggestionsStatus = document.getElementById("suggestions-status");
const suggestionsGrid = document.getElementById("suggestions-grid");
const getSuggestionsBtn = document.getElementById("get-suggestions-btn");

getSuggestionsBtn.addEventListener("click", async () => {
  if (selectedGenres.size === 0) {
    showStatus(suggestionsStatus, "Pick at least one genre first.", "err");
    return;
  }
  suggestionsGrid.innerHTML = "";
  showStatus(suggestionsStatus, "Finding books for you...", "");

  const ownedTitles = new Set(books.map((b) => (b.title || "").trim().toLowerCase()));

  try {
    const data = await getRecommendations({
      genres: [...selectedGenres],
      mood: selectedMood,
      length: selectedLength,
      favorite: favoriteInput.value.trim(),
      ownedTitles,
    });
    showStatus(suggestionsStatus, data.length ? "" : "No suggestions found — try different genres.", "");
    renderSuggestions(data);
  } catch (err) {
    showStatus(suggestionsStatus, "Could not reach Open Library right now.", "err");
  }
});

async function addSuggestedBook(suggestion, btn) {
  btn.disabled = true;
  btn.textContent = "Adding...";

  const book = {
    id: crypto.randomUUID(),
    isbn: null,
    title: suggestion.title,
    authors: suggestion.authors || "",
    publisher: "",
    published_date: "",
    cover_url: suggestion.cover_url || "",
    added_at: new Date().toISOString(),
  };

  books.push(book);
  try {
    await persistBooks();
    btn.textContent = "Added ✓";
    return true;
  } catch (err) {
    books.pop();
    btn.disabled = false;
    btn.textContent = "+ Add to library";
    return false;
  }
}

function renderSuggestions(list) {
  suggestionsGrid.innerHTML = "";
  for (const book of list) {
    const card = document.createElement("div");
    card.className = "book-card";
    const cover = book.cover_url
      ? `<img class="cover" src="${book.cover_url}" alt="">`
      : `<div class="cover placeholder">${escapeHtml(book.title)}</div>`;
    const rating = book.rating
      ? `<div class="rating">★ ${book.rating.toFixed(1)}${book.ratings_count ? ` (${book.ratings_count.toLocaleString()})` : ""}</div>`
      : "";
    card.innerHTML = `
      ${cover}
      <div class="title">${escapeHtml(book.title)}</div>
      <div class="authors">${escapeHtml(book.authors || "Unknown author")}</div>
      ${rating}
      <button class="add-suggestion-btn">+ Add to library</button>
    `;
    card.querySelector(".cover").addEventListener("click", () => openBookModal(book));
    card.querySelector(".title").addEventListener("click", () => openBookModal(book));

    const btn = card.querySelector(".add-suggestion-btn");
    btn.addEventListener("click", () => addSuggestedBook(book, btn));
    suggestionsGrid.appendChild(card);
  }
}

// ---------- book detail modal ----------

const bookModal = document.getElementById("book-modal");
const modalCover = document.getElementById("modal-cover");
const modalTitle = document.getElementById("modal-title");
const modalAuthors = document.getElementById("modal-authors");
const modalRating = document.getElementById("modal-rating");
const modalBreakdown = document.getElementById("modal-breakdown");
const modalDescription = document.getElementById("modal-description");
const modalAddBtn = document.getElementById("modal-add-btn");
const modalCloseBtn = document.getElementById("modal-close-btn");

async function openBookModal(book) {
  modalCover.src = book.cover_url || "";
  modalCover.style.visibility = book.cover_url ? "visible" : "hidden";
  modalTitle.textContent = book.title;
  modalAuthors.textContent = book.authors || "Unknown author";
  modalRating.textContent = book.rating
    ? `★ ${book.rating.toFixed(1)} average${book.ratings_count ? ` · ${book.ratings_count.toLocaleString()} ratings` : ""}`
    : "";
  modalBreakdown.innerHTML = "";
  modalDescription.textContent = "Loading summary...";
  modalAddBtn.disabled = false;
  modalAddBtn.textContent = "+ Add to library";
  modalAddBtn.onclick = () => addSuggestedBook(book, modalAddBtn);

  bookModal.classList.remove("hidden");

  if (!book.work_key) {
    modalDescription.textContent = "No summary available for this book.";
    return;
  }

  try {
    const data = await getBookDetail(book.work_key);
    modalDescription.textContent = data.description
      ? data.description.trim()
      : "No summary available for this book.";
    renderRatingBreakdown(data.rating_counts);
  } catch (err) {
    modalDescription.textContent = "Couldn't load the summary right now.";
  }
}

function renderRatingBreakdown(counts) {
  modalBreakdown.innerHTML = "";
  if (!counts) return;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) return;

  for (let star = 5; star >= 1; star--) {
    const count = counts[String(star)] || 0;
    const pct = Math.round((count / total) * 100);
    const row = document.createElement("div");
    row.className = "bar-row";
    row.innerHTML = `
      <span>${star}★</span>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      <span>${count}</span>
    `;
    modalBreakdown.appendChild(row);
  }
}

function closeBookModal() {
  bookModal.classList.add("hidden");
}

modalCloseBtn.addEventListener("click", closeBookModal);
bookModal.addEventListener("click", (e) => {
  if (e.target === bookModal) closeBookModal();
});

// ---------- PWA service worker ----------

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

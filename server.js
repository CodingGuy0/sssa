const http = require("node:http");
const { mkdir, readFile, rename, unlink, writeFile } = require("node:fs/promises");
const path = require("node:path");

const root = __dirname;
const dataFile = path.resolve(
  process.env.LIBRARY_DATA_FILE || path.join(root, "data", "library.json")
);
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
const maxBodyBytes = 2 * 1024 * 1024;
const allowedTypes = new Set(["book", "magazine"]);
const allowedStatuses = new Set(["available", "borrowed"]);
const allowedRoles = new Set(["member", "librarian"]);

function getPublicBaseUrl(request) {
  const configuredUrl = process.env.PUBLIC_URL;
  if (configuredUrl) {
    return configuredUrl.replace(/\/+$/, "");
  }
  return `http://${request.headers.host || "localhost"}`;
}

function sendText(response, status, contentType, body) {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validateLibraryData(data) {
  if (
    !data ||
    !Array.isArray(data.items) ||
    !Array.isArray(data.users) ||
    !Array.isArray(data.loans)
  ) {
    return "Expected items, users, and loans arrays.";
  }

  for (const item of data.items) {
    if (
      !item ||
      !allowedTypes.has(item.type) ||
      !isNonEmptyString(item.id) ||
      !isNonEmptyString(item.title) ||
      !isNonEmptyString(item.author) ||
      !Number.isInteger(item.year) ||
      !allowedStatuses.has(item.status)
    ) {
      return "An item has invalid or missing fields.";
    }
    if (item.type === "book" && (!Number.isInteger(item.pages) || item.pages < 1)) {
      return "A book must have a positive page count.";
    }
    if (
      item.type === "magazine" &&
      (!Number.isInteger(item.issueNumber) ||
        item.issueNumber < 1 ||
        !isNonEmptyString(item.month))
    ) {
      return "A magazine must have a valid issue number and month.";
    }
  }

  for (const user of data.users) {
    if (
      !user ||
      !isNonEmptyString(user.id) ||
      !isNonEmptyString(user.name) ||
      !isNonEmptyString(user.email) ||
      !allowedRoles.has(user.role)
    ) {
      return "A user has invalid or missing fields.";
    }
  }

  for (const loan of data.loans) {
    if (
      !loan ||
      !isNonEmptyString(loan.id) ||
      !isNonEmptyString(loan.itemId) ||
      !isNonEmptyString(loan.userId) ||
      !isNonEmptyString(loan.borrowDate) ||
      !isNonEmptyString(loan.dueDate) ||
      !(loan.returnDate === null || isNonEmptyString(loan.returnDate)) ||
      Number.isNaN(Date.parse(loan.borrowDate)) ||
      Number.isNaN(Date.parse(loan.dueDate)) ||
      (loan.returnDate !== null && Number.isNaN(Date.parse(loan.returnDate)))
    ) {
      return "A loan has invalid or missing fields.";
    }
  }

  return null;
}

async function readRequestBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

async function handleLibraryRequest(request, response) {
  if (request.method === "GET") {
    try {
      const contents = await readFile(dataFile, "utf8");
      sendJson(response, 200, JSON.parse(contents));
    } catch (error) {
      if (error.code === "ENOENT") {
        const borrowDate = new Date();
        borrowDate.setDate(borrowDate.getDate() - 17);
        const dueDate = new Date(borrowDate);
        dueDate.setDate(dueDate.getDate() + 14);
        const seedData = {
          items: [
            { id: "BK-101", type: "book", title: "ვეფხისტყაოსანი", author: "შოთა რუსთაველი", year: 1712, isbn: "978-9941-15-101-1", pages: 340, status: "available" },
            { id: "BK-102", type: "book", title: "დათა თუთაშხია", author: "ჭაბუა ამირეჯიბი", year: 1975, isbn: "978-9941-23-204-8", pages: 720, status: "borrowed" },
            { id: "MG-201", type: "magazine", title: "National Geographic საქართველო", author: "NatGeo რედაქცია", year: 2024, issueNumber: 142, month: "ოქტომბერი", status: "available" },
          ],
          users: [
            { id: "USR-01", name: "გიორგი ბერიძე", email: "giorgi.b@example.ge", role: "member" },
            { id: "USR-02", name: "ნინო კაპანაძე", email: "nino.k@example.ge", role: "librarian" },
          ],
          loans: [
            { id: "LN-5001", itemId: "BK-102", userId: "USR-01", borrowDate: borrowDate.toISOString(), dueDate: dueDate.toISOString(), returnDate: null },
          ],
        };
        await mkdir(path.dirname(dataFile), { recursive: true });
        await writeFile(dataFile, `${JSON.stringify(seedData, null, 2)}\n`, "utf8");
        sendJson(response, 200, seedData);
        return;
      }
      throw error;
    }
    return;
  }

  if (request.method === "PUT") {
    const data = await readRequestBody(request);
    const validationError = validateLibraryData(data);
    if (validationError) {
      sendJson(response, 400, { error: validationError });
      return;
    }

    await mkdir(path.dirname(dataFile), { recursive: true });
    const temporaryFile = `${dataFile}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(temporaryFile, `${JSON.stringify(data, null, 2)}\n`, {
        encoding: "utf8",
        flag: "wx",
      });
      await rename(temporaryFile, dataFile);
    } catch (error) {
      await unlink(temporaryFile).catch(() => {});
      throw error;
    }

    sendJson(response, 200, { saved: true });
    return;
  }

  response.setHeader("Allow", "GET, PUT");
  sendJson(response, 405, { error: "Method not allowed." });
}

const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/dist/index.js", ["dist/index.js", "text/javascript; charset=utf-8"]],
  ["/dist/models.js", ["dist/models.js", "text/javascript; charset=utf-8"]],
  ["/dist/library.js", ["dist/library.js", "text/javascript; charset=utf-8"]],
  ["/dist/ui.js", ["dist/ui.js", "text/javascript; charset=utf-8"]],
  ["/favicon.svg", ["favicon.svg", "image/svg+xml"]],
  ["/src/output.css", ["src/output.css", "text/css; charset=utf-8"]],
]);

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  try {
    if (url.pathname === "/api/library") {
      await handleLibraryRequest(request, response);
      return;
    }

    if (request.method === "GET" && url.pathname === "/robots.txt") {
      const baseUrl = getPublicBaseUrl(request);
      sendText(
        response,
        200,
        "text/plain; charset=utf-8",
        `User-agent: *\nAllow: /\n\nSitemap: ${baseUrl}/sitemap.xml\n`
      );
      return;
    }

    if (request.method === "GET" && url.pathname === "/sitemap.xml") {
      const baseUrl = getPublicBaseUrl(request);
      const escapedBaseUrl = baseUrl
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      sendText(
        response,
        200,
        "application/xml; charset=utf-8",
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${escapedBaseUrl}/</loc>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`
      );
      return;
    }

    if (request.method === "GET" && staticFiles.has(url.pathname)) {
      const [fileName, contentType] = staticFiles.get(url.pathname);
      let contents = await readFile(path.join(root, fileName));
      if (fileName === "index.html") {
        const baseUrl = getPublicBaseUrl(request);
        contents = contents
          .toString("utf8")
          .replaceAll('href="/"', `href="${baseUrl}/"`)
          .replaceAll('content="/"', `content="${baseUrl}/"`)
          .replaceAll('"url": "/"', `"url": "${baseUrl}/"`);
      }
      response.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
      });
      response.end(contents);
      return;
    }

    sendJson(response, 404, { error: "Not found." });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) {
      console.error("Request failed:", error);
    }
    if (!response.headersSent) {
      sendJson(response, statusCode, {
        error: statusCode === 500 ? "The local library server could not complete the request." : error.message,
      });
    } else {
      response.destroy(error);
    }
  }
});

server.listen(port, host, () => {
  const address = server.address();
  const listeningPort = address && typeof address === "object" ? address.port : port;
  const displayHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  console.log(`Library app is available at http://${displayHost}:${listeningPort}`);
  console.log(`Library data is stored in ${dataFile}`);
});

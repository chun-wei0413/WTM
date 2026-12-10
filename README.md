![Where's That Meme? (WTM)](./docs/images/wtm-logo.svg)

**English** · [繁體中文](README.zh-TW.md)

A personal meme library: you describe the situation, and it finds the meme.

## Why

While chatting, you sometimes want to answer with a meme. You remember the **situation** it fits,
but not its **name**, so you cannot find the one you want at that moment. And a phone full of saved
memes is hard to search and takes up space.

WTM keeps your memes in one place, each one described by what it means and when to use it,
so remembering the situation is enough to find it.

## What you can do

WTM has three things, one page each.

### 1. Find memes

Type what you would say out loud, or describe the picture itself. Below the search bar are the most common
recent searches as shortcuts, and below those a random handful of memes to browse. Every meme has a
**download** and a **favorite** button, and a **report** button for when the description or tags do not fit.

You are chatting, and the other person says something you cannot make sense of. You do not know what
that "confused guy" meme is called, so you type:

> **when I do not understand what someone just said**

and the meme that fits comes back:

![A smiling man looking confused, with question marks around him](./docs/images/confused-nick-young.jpeg)

You can also describe **the picture itself**, the way you would to a friend who cannot remember
its name: what it looks like, or the nickname people give it. Either of these finds the same meme:

> **a smiling guy with question marks around his head**
>
> **confused Nick Young**

*(Illustration of the intended behaviour; the picture is a meme collected from the web.)*

If you would rather not choose yourself, switch the search bar to **Pick one for me** and describe the situation
("my friend keeps saying I over-react, pick a meme to answer him"). WTM finds the eight closest memes, offers the closest one
with a language model's note on whether and why it fits (written by AI, so it can be wrong), and keeps the others below as
alternatives. It only ever offers memes from the library.

### 2. Favorites

Star the memes you will want again. They are listed on their own page, so next time you do not need to
search: one click to download.

### 3. Meme maker

Pick one of your favorites and make it your own: draw text boxes on the picture, type the text, choose how it
looks, and download the result. The picture is drawn in your browser and is never sent to the server, so what
you make stays with you.

## Adding memes to the library

WTM accepts individual images, folders, and image URLs. It keeps source information and deduplicates identical and
near-identical pictures. The standard import flow uses a configured vision model to describe the meme, its uses, and
the text in the image.

When someone reports a meme, the vision model looks at the picture again, with their complaint in hand, and the
administrator sees both side by side ("user report: ...; suggested change: ...") to adopt or dismiss.

## Architecture

Semantic search uses BGE-M3 embeddings and cosine distance. Keyword search uses BM25. WTM combines their rankings
with Convex Fusion. During indexing, BGE-M3 embeds the approved annotation text, and WTM writes both the text and
its vector to the search index. The image files are stored in S3-compatible object storage.

[![WTM Meme Search and Indexing Workflow](docs/images/search-architecture.en.drawio.png)](docs/images/search-architecture.en.drawio.png)

[Editable flowchart](docs/images/search-architecture.en.drawio) · [Traditional Chinese flowchart](docs/images/search-architecture.drawio.png)

### Batch meme annotation

GPT‑6.2 Sol drafts the annotation and plans verification in one
call. A fresh Sol call receives only the original image, relevant sources, and questions. Sol uses the answers to
revise the draft. The complete annotation must pass verification before it enters the search index. New evidence
allows one targeted recheck. Cases that still cannot be confirmed go to manual review.

CoVe is the four-stage method for drafting, planning verification, answering verification questions, and revising the
answer. Its 2-Step variant uses separate calls for planning and answering, keeping the draft out of the answering
call. WTM uses this separation for batch annotation. [CoVe, Findings of ACL 2024](https://aclanthology.org/2024.findings-acl.212/) · [WTM design details](docs/technical.md#batch-meme-annotation-and-indexing) · [Batch runner instructions](docs/annotation-batch.md)

## Before you run it for real

- **It is a personal tool, not a service.** There is no logout or password reset, the sign-in token is kept in the
  browser's `sessionStorage` and there is no Content-Security-Policy, so do not expose it to the internet as it is.
- **The library is yours to fill, and yours to answer for.** The repository contains no collected pictures. A picture
  fetched from an address is downloaded politely (it obeys `robots.txt`, waits between requests and says who it is), but what
  you add is still other people's work: follow each site's terms and respect the copyright of the pictures.

## License

The code is under the [MIT License](LICENSE). That covers the code, not everything in the repository: the example
picture in `docs/images/confused-nick-young.jpeg` is a meme collected from the web and belongs to whoever made it.

## Run it from Docker

The images are on Docker Hub (`russellli/wtm-backend`, `russellli/wtm-web`). With the project's `.env` in place:

```bash
docker compose --project-directory . -f deployment/compose/docker-compose.app.yml up -d   # then open http://localhost:8080
```

See [docs/technical.md](docs/technical.md#docker-images-ci-and-releases) for what it starts and how releases are made.

## More

How to run it, the API, the design decisions and the known limitations are in
[docs/technical.md](docs/technical.md) and [docs/DECISIONS.md](docs/DECISIONS.md). Running it on a Mac, and moving a library
from one computer to another (or backing it up), is in [docs/macos.md](docs/macos.md).

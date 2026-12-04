import { getFile, getFileBase64, listDirectory, createAtomicCommit, deleteFile } from '../../../_lib/github.js';
import { parseYamlFrontmatter, buildNjkContent } from '../../../_lib/njk.js';

export async function onRequestPost({ request, env, params }) {
  const { slug: sourceSlug } = params;
  try {
    const { src, targetSlug } = await request.json();
    if (!src || !targetSlug) {
      return new Response(JSON.stringify({ error: 'src and targetSlug are required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (sourceSlug === targetSlug) {
      return new Response(JSON.stringify({ error: 'Source and target must be different' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const imagePath = src.startsWith('/') ? 'src' + src : src;

    const [sourceNjk, targetNjk, projectsFile, imageFile, targetDir] = await Promise.all([
      getFile(env, `src/projects/${sourceSlug}.njk`, 'dev'),
      getFile(env, `src/projects/${targetSlug}.njk`, 'dev'),
      getFile(env, 'src/_data/projects.json', 'dev'),
      getFileBase64(env, imagePath, 'dev'),
      listDirectory(env, `src/assets/images/${targetSlug}`, 'dev'),
    ]);

    const sourceFm = parseYamlFrontmatter(sourceNjk.content).frontmatter;
    const targetFm = parseYamlFrontmatter(targetNjk.content).frontmatter;

    const imageEntry = sourceFm.images.find(img => img.src === src);
    if (!imageEntry) {
      return new Response(JSON.stringify({ error: 'Image not found in source collection' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    sourceFm.images = sourceFm.images.filter(img => img.src !== src);

    const numbered = targetDir
      .filter(f => /^\d{2}\.jpg$/.test(f.name))
      .map(f => parseInt(f.name, 10));
    const nextNum = (numbered.length > 0 ? Math.max(...numbered) : 0) + 1;
    const newFilename = String(nextNum).padStart(2, '0') + '.jpg';
    const newImagePath = `src/assets/images/${targetSlug}/${newFilename}`;
    const newSrc = `/assets/images/${targetSlug}/${newFilename}`;

    const movedEntry = { ...imageEntry, src: newSrc };
    targetFm.images.unshift(movedEntry);

    const projects = JSON.parse(projectsFile.content);
    const sourceProject = projects.find(p => p.slug === sourceSlug);
    const targetProject = projects.find(p => p.slug === targetSlug);
    if (sourceProject) {
      sourceProject.count = sourceFm.images.length;
      if (sourceProject.thumbnail === src) {
        sourceProject.thumbnail = sourceFm.images.length > 0
          ? sourceFm.images[0].src
          : '/assets/images/placeholder.jpg';
      }
    }
    if (targetProject) {
      targetProject.count = targetFm.images.length;
    }

    const imageBase64 = imageFile.content;

    await createAtomicCommit(env, 'dev', [
      { path: newImagePath, content: imageBase64, encoding: 'base64' },
      { path: `src/projects/${sourceSlug}.njk`, content: buildNjkContent(sourceFm) },
      { path: `src/projects/${targetSlug}.njk`, content: buildNjkContent(targetFm) },
      { path: 'src/_data/projects.json', content: JSON.stringify(projects, null, 2) + '\n' },
    ], `Move "${imageEntry.title}" from ${sourceFm.title} to ${targetFm.title} via admin`);

    await deleteFile(env, imagePath, imageFile.sha, `Remove moved image from ${sourceSlug} via admin`);

    return new Response(JSON.stringify({ ok: true, newSrc }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

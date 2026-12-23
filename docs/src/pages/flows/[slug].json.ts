// Every example of the package as a file of the site (/tessera/flows/<slug>.json), for the Copy button of the template
// gallery: made from examples/ at build time, so there is no second copy to keep.
const files = import.meta.glob<string>('../../../../examples/*/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const getStaticPaths = () =>
  Object.entries(files).map(([file, flow]) => {
    // the same slug as the pictures (docs/shots/lib.cjs listExamples)
    const name = file
      .split('/')
      .pop()!
      .replace(/\.json$/, '');
    return { params: { slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-') }, props: { flow } };
  });

export const GET = ({ props }: { props: { flow: string } }) =>
  new Response(props.flow, { headers: { 'Content-Type': 'application/json' } });

import { PageHeader } from "../../ui/components";
import { walkthroughFlows } from "./send-usa-kenya";

export default function AppWalkthroughPage() {
  const flow = walkthroughFlows[0];
  if (!flow) {
    return null;
  }

  return (
    <section className="walkthrough">
      <PageHeader
        title="App walkthrough"
        description="Each flow is one visit in the product. The count is the number of actions that read, insert, or update tables on that visit."
      />
      <ol className="walkthrough-flows">
        {walkthroughFlows.map((item) => (
          <li key={item.id}>
            <a href={`#${item.id}`}>{item.title}</a>
          </li>
        ))}
      </ol>
      <article id={flow.id}>
        <header className="walkthrough-summary">
          <h2>{flow.title}</h2>
          <p>{flow.summary}</p>
          <p>
            <strong>{flow.actions.length} actions.</strong> {flow.endsAs}
          </p>
        </header>
        <h3>This count assumes</h3>
        <ul>
          {flow.assumptions.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <ol className="walkthrough-actions">
          {flow.actions.map((action, index) => (
            <li key={action.title}>
              <h3>
                {index + 1}. {action.title}
              </h3>
              <p>{action.detail}</p>
              <div className="ui-table-wrap">
                <table className="ui-table">
                  <thead>
                    <tr>
                      <th>Effect</th>
                      <th>Tables</th>
                      <th>What happens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {action.effects.map((effect) => (
                      <tr key={`${effect.effect}-${effect.tables}`}>
                        <td>{effect.effect}</td>
                        <td>
                          <code>{effect.tables}</code>
                        </td>
                        <td>{effect.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </li>
          ))}
        </ol>
      </article>
    </section>
  );
}

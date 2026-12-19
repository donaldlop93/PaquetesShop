import { Icon, type IconName } from '../components/Icon';

interface ComingSoonViewProps {
  icon: IconName;
  title: string;
  description: string;
  features: string[];
}

export function ComingSoonView({ icon, title, description, features }: ComingSoonViewProps) {
  return (
    <div className="view-stack">
      <header className="view-header">
        <div>
          <p className="eyebrow">Próximo bloque</p>
          <h1>{title}</h1>
          <p className="muted">{description}</p>
        </div>
      </header>
      <section className="panel coming-soon">
        <span className="empty-icon accent">
          <Icon name={icon} size={30} />
        </span>
        <h2>Módulo en preparación</h2>
        <p className="muted">
          La base de datos y la API ya están listas. La interfaz se conectará en el siguiente bloque de
          implementación.
        </p>
        <ul className="feature-checklist">
          {features.map((feature) => (
            <li key={feature}>
              <Icon name="check" size={16} />
              {feature}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

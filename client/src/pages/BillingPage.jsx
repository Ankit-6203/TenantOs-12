import {
  CreditCard,
  Activity,
  CalendarDays,
  Receipt,
  Info,
} from 'lucide-react';

export default function BillingPage() {
  const summary = [
    {
      label: 'Subscription plan',
      value: 'Not available',
      description: 'Awaiting subscription API',
      icon: CreditCard,
    },
    {
      label: 'Billing status',
      value: 'Not available',
      description: 'Awaiting billing API',
      icon: Receipt,
    },
    {
      label: 'API requests',
      value: 'Not available',
      description: 'Awaiting usage API',
      icon: Activity,
    },
    {
      label: 'Billing period',
      value: 'Not available',
      description: 'Awaiting billing period data',
      icon: CalendarDays,
    },
  ];

  return (
    <section className="tb-management tb-billing">
      <div className="tb-management-heading">
        <div>
          <span className="tb-management-eyebrow">
            WORKSPACE FINANCE
          </span>
          <h2>Billing overview</h2>
          <p>
            Monitor your subscription, API consumption and billing activity.
          </p>
        </div>
      </div>

      <div className="tb-alert-info" role="status">
        <Info size={17} />
        Billing information will appear when the backend billing APIs
        are available and connected.
      </div>

      <div className="tb-billing-grid">
        {summary.map(({ label, value, description, icon: Icon }) => (
          <article className="tb-billing-card" key={label}>
            <div className="tb-billing-card-top">
              <span className="tb-icon">
                <Icon size={19} />
              </span>
              <span>{label}</span>
            </div>

            <h3>{value}</h3>
            <p>{description}</p>
          </article>
        ))}
      </div>

      <section className="tb-billing-section">
        <div className="tb-billing-section-heading">
          <div>
            <span className="tb-management-eyebrow">
              SUBSCRIPTION
            </span>
            <h3>Subscription details</h3>
          </div>
        </div>

        <div className="tb-billing-empty">
          <CreditCard size={30} />
          <strong>Subscription details are not available yet</strong>
          <p>
            Plan name, subscription status, renewal date and billing
            period will be displayed after backend integration.
          </p>
        </div>
      </section>

      <section className="tb-billing-section">
        <div className="tb-billing-section-heading">
          <div>
            <span className="tb-management-eyebrow">
              USAGE ANALYTICS
            </span>
            <h3>API usage history</h3>
          </div>
        </div>

        <div className="tb-billing-empty">
          <Activity size={30} />
          <strong>Usage history is not available yet</strong>
          <p>
            Daily and monthly API request history will appear here
            when the usage history API is connected.
          </p>
        </div>
      </section>
    </section>
  );
}

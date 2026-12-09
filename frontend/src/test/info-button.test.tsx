import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { InfoButton, PageHeading, TextField } from '../components/ui';
import { expectNoViolations } from './utils';

describe('Info button: extra explanation on demand', () => {
  it('is closed to start with, says so, and opens and closes on press', async () => {
    render(<InfoButton label="About the cut-off">Lunch can be changed until 10:30 AM.</InfoButton>);
    const button = screen.getByRole('button', { name: 'About the cut-off' });
    const text = screen.getByText('Lunch can be changed until 10:30 AM.');

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(text).not.toBeVisible();
    expect(button).toHaveAttribute('aria-controls', text.closest('[id]')!.id);

    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(text).toBeVisible();

    await userEvent.click(button);
    expect(text).not.toBeVisible();
  });

  it('works from the keyboard (Enter and Space)', async () => {
    render(<InfoButton label="Help">Details</InfoButton>);
    const button = screen.getByRole('button', { name: 'Help' });

    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard(' ');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('the page heading keeps its explanation behind one small button', async () => {
    render(<PageHeading info="Departments are never deleted.">Departments</PageHeading>);

    expect(screen.getByRole('heading', { level: 1, name: 'Departments' })).toBeInTheDocument();
    expect(screen.getByText('Departments are never deleted.')).not.toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'About this page' }));
    expect(screen.getByText('Departments are never deleted.')).toBeVisible();
  });

  it('a heading without an explanation has no button', () => {
    render(<PageHeading>Plain</PageHeading>);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('a form hint sits behind a button next to the label but still describes the field for a screen reader', async () => {
    render(<TextField name="n" label="Cut-off time" hint="Local time after which people cannot change a lunch." />);
    const input = screen.getByLabelText('Cut-off time');

    expect(screen.getByText(/Local time after which/)).not.toBeVisible();
    expect(input).toHaveAccessibleDescription('Local time after which people cannot change a lunch.');

    await userEvent.click(screen.getByRole('button', { name: 'About Cut-off time' }));
    expect(screen.getByText(/Local time after which/)).toBeVisible();
  });

  it('a field without a hint has no button', () => {
    render(<TextField name="n" label="Name" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('has no accessibility violations open or closed', async () => {
    const { container } = render(
      <div>
        <PageHeading info="About this screen.">Title</PageHeading>
        <InfoButton label="More">Details</InfoButton>
        <TextField name="n" label="Field" hint="A hint." />
      </div>,
    );
    await expectNoViolations(container);
    for (const b of screen.getAllByRole('button')) await userEvent.click(b);
    await expectNoViolations(container);
  });
});

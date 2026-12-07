import React from "react";

interface ModulePlaceholderPageProps {
  title: string;
  phase: string;
  description: string;
  plannedFeatures: string[];
}

export const ModulePlaceholderPage: React.FC<ModulePlaceholderPageProps> = ({
  title,
  phase,
  description,
  plannedFeatures,
}) => {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
          Scheduled for {phase}
        </span>
      </div>
      <p className="text-sm text-slate-600">{description}</p>
      <div className="pt-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
          Planned Capabilities
        </h2>
        <ul className="list-disc list-inside space-y-1 text-sm text-slate-700">
          {plannedFeatures.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};
